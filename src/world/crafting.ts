import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getRecipe, listRecipes } from '../db/repositories/recipes.js';
import { ifCarried, kg } from './carry.js';
import { takeItem, giveItem, loadedProblem } from './inventory.js';
import { listRecipeItems } from '../db/repositories/recipeItems.js';
import type { Db, RecipeRow } from '../types.js';

/** A recipe's two sides in words ("2× Ferrite Ore + 1× Water Flask"), and what it makes, by name. */
export function recipeParts(db: Db, recipeId: string): {
  inputs: string; outputs: string; made: string[];
  /** Each line as [qty, name], for a summary that escapes the names (2026-12-21). */
  inputList: [number, string][]; outputList: [number, string][];
} {
  const lines = listRecipeItems(db, recipeId);
  const name = (id: string) => getItemDef(db, id)?.name ?? id;
  const list = (role: string) => lines.filter((l) => l.role === role).map((l): [number, string] => [l.qty, name(l.item_id)]);
  const part = (role: string) => list(role).map(([q, n]) => `${q}× ${n}`).join(' + ') || '—';
  return { inputs: part('input'), outputs: part('output'), made: lines.filter((l) => l.role === 'output').map((l) => name(l.item_id)), inputList: list('input'), outputList: list('output') };
}

export function recipeValidHere(db: Db, userId: string, recipe: RecipeRow): boolean {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return false;
  if (!recipe.required_biome) return true;
  const loc = getLocation(db, player.current_location_id);
  return !!loc && loc.biome === recipe.required_biome;
}

export function heldQty(db: Db, userId: string, itemId: string): number {
  const def = getItemDef(db, itemId);
  if (def?.is_unique === 1) {
    return listInstances(db, 'player', userId).filter((i) => i.item_id === itemId).length;
  }
  return getStack(db, 'player', userId, itemId)?.quantity ?? 0;
}

export function missingInputs(db: Db, userId: string, recipeId: string): { itemId: string; need: number; have: number }[] {
  const inputs = listRecipeItems(db, recipeId).filter((l) => l.role === 'input');
  const short: { itemId: string; need: number; have: number }[] = [];
  for (const inp of inputs) {
    const have = heldQty(db, userId, inp.item_id);
    if (have < inp.qty) short.push({ itemId: inp.item_id, need: inp.qty, have });
  }
  return short;
}

export function availableRecipes(db: Db, userId: string): RecipeRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  const biome = getLocation(db, player.current_location_id)?.biome ?? null;
  return listRecipes(db).filter((r) => !r.required_biome || r.required_biome === biome);
}

/** Refused, with nothing used up, when it leaves them with more than they can carry: what it uses counts as gone (2026-12-21). */
export function craft(db: Db, userId: string, recipeId: string, now: number): { ok: boolean; reason?: string } {
  return ifCarried(db, [userId], () => craftIt(db, userId, recipeId, now), (_, adds, room) => ({ ok: false, reason: `That would add ${kg(adds)}, and you have room for ${kg(Math.max(0, room))}.` }));
}
function craftIt(db: Db, userId: string, recipeId: string, now: number): { ok: boolean; reason?: string } {
  const recipe = getRecipe(db, recipeId);
  if (!recipe) return { ok: false, reason: 'No such recipe.' };
  if (!recipeValidHere(db, userId, recipe)) return { ok: false, reason: "You can't craft that here." };

  const missing = missingInputs(db, userId, recipeId);
  if (missing.length > 0) {
    const summary = missing.map((m) => `${m.need - m.have}× ${getItemDef(db, m.itemId)?.name ?? m.itemId}`).join(', ');
    return { ok: false, reason: `You're missing ${summary}.` };
  }

  const lines = listRecipeItems(db, recipeId);
  const inputs = lines.filter((l) => l.role === 'input');
  const outputs = lines.filter((l) => l.role === 'output');
  const holder = { type: 'player' as const, id: userId };
  for (const inp of inputs) {
    const loaded = loadedProblem(db, holder, inp.item_id, inp.qty);
    if (loaded) return { ok: false, reason: loaded };
  }
  try {
    db.transaction(() => {
      for (const inp of inputs) {
        const r = takeItem(db, holder, inp.item_id, inp.qty);
        if (!r.ok) throw new Error(r.reason ?? 'take failed');
      }
      for (const out of outputs) {
        const r = giveItem(db, holder, out.item_id, out.qty, now);
        if (!r.ok) throw new Error(r.reason ?? 'give failed');
      }
    })();
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  return { ok: true };
}
