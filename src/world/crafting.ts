import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { listRecipes } from '../db/repositories/recipes.js';
import { listRecipeItems } from '../db/repositories/recipeItems.js';
import type { Db, RecipeRow } from '../types.js';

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
