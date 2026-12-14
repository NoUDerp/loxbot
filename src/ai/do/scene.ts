/**
 * What the `/do` interpreter is shown, built from live game state. Every name
 * maps back to the game's own id, so a tool call can be checked against what
 * really exists — and is checked again when the action runs.
 */
import { getItemDef } from '../../db/repositories/itemDefs.js';
import { getLocation, listActiveLocations } from '../../db/repositories/locations.js';
import { getConsumableEffect } from '../../db/repositories/mood.js';
import { listDiscoveries } from '../../db/repositories/playerDiscoveries.js';
import { getBalance, getPlayer, listActivePlayersAt } from '../../db/repositories/players.js';
import type { Db } from '../../types.js';
import { availableEncounters } from '../../world/encounters.js';
import { holderContents } from '../../world/inventory.js';
import { availableResources, biomeResourceFor } from '../../world/mining.js';
import { reachableForPlayer } from '../../world/prison.js';

export type ItemRef = { kind: 'stack'; itemId: string } | { kind: 'instance'; instanceId: number };
/** `name` is the label the model picks from (made unique); `display` is the game's own name, for what players read. */
export interface SceneItem { name: string; display: string; ref: ItemRef; quantity: number }
export interface ScenePlace { name: string; display: string; id: string; planet: string; reachable: boolean }

export interface DoScene {
  userId: string;
  actor: string;
  locationId: string;
  place: string;
  planet: string;
  /** Every other place the player knows of (discovered, or a path from here); `reachable` = a path leads there. */
  places: ScenePlace[];
  /** Other characters here. */
  present: string[];
  /** The same characters with their players' ids (for their profiles); `present` stays names only for the prompts. */
  people?: { name: string; userId: string }[];
  carrying: SceneItem[];
  ground: SceneItem[];
  /** The carried stacks that can be eaten or drunk. */
  consumables: SceneItem[];
  credits: number;
  creatures: { name: string; id: string }[];
  resources: { name: string; itemId: string; method: 'gather' | 'mine' }[];
}

export const titleCase = (slug: string) => slug.replace(/(^|-)(\w)/g, (_, sep: string, c: string) => (sep ? ' ' : '') + c.toUpperCase());

/** Make each name unique (a tool's enum can't hold the same name twice). */
function uniqueNames<T extends { name: string }>(items: T[], qualify: (t: T) => string): T[] {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.name, (counts.get(i.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return items.map((i) => {
    if ((counts.get(i.name) ?? 0) < 2) return i;
    let name = qualify(i);
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    if (n > 1) name = `${name} #${n}`;
    return { ...i, name };
  });
}

function items(db: Db, holder: { type: 'player' | 'location'; id: string }): SceneItem[] {
  const { stacks, instances } = holderContents(db, holder);
  return uniqueNames(
    [
      ...stacks.map((s) => ({ name: s.name, display: s.name, ref: { kind: 'stack', itemId: s.itemId } as ItemRef, quantity: s.quantity })),
      ...instances.map((i) => ({ name: i.name, display: i.name, ref: { kind: 'instance', instanceId: i.instanceId } as ItemRef, quantity: 1 })),
    ],
    (i) => (i.ref.kind === 'instance' ? `${i.name} (unique)` : i.name),
  );
}

export function buildDoScene(db: Db, userId: string, now: number): DoScene | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return null;
  const here = getLocation(db, player.current_location_id);
  if (!here) return null;
  const reachable = new Set(reachableForPlayer(db, userId).map((l) => l.id));
  // Fog of war: only places the player has discovered, or can walk to from here.
  const known = new Set(listDiscoveries(db, userId));
  const places = uniqueNames(
    listActiveLocations(db)
      .filter((l) => l.id !== here.id && (reachable.has(l.id) || known.has(l.id)))
      .map((l) => ({ name: l.name, display: l.name, id: l.id, planet: titleCase(l.planet), reachable: reachable.has(l.id) })),
    (p) => `${p.name} (${p.planet})`,
  );
  const others = listActivePlayersAt(db, here.id).filter((p) => p.user_id !== userId);
  const carrying = items(db, { type: 'player', id: userId });
  const resources = (['gather', 'mine'] as const).flatMap((method) =>
    availableResources(db, here.id, method)
      .filter((r) => biomeResourceFor(db, here.id, r.item_id))
      .map((r) => ({ name: getItemDef(db, r.item_id)?.name ?? r.item_id, itemId: r.item_id, method })),
  );
  return {
    userId,
    actor: player.character_name,
    locationId: here.id,
    place: here.name,
    planet: titleCase(here.planet),
    places,
    present: others.map((p) => p.character_name),
    people: others.map((p) => ({ name: p.character_name, userId: p.user_id })),
    carrying,
    ground: items(db, { type: 'location', id: here.id }),
    consumables: carrying.filter((i) => i.ref.kind === 'stack' && getConsumableEffect(db, i.ref.itemId)),
    credits: getBalance(db, userId),
    creatures: availableEncounters(db, userId, 'monster', now).map((e) => ({ name: e.name, id: e.id })),
    resources,
  };
}

/** The scene as the interpreter reads it. */
export function sceneText(s: DoScene): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');
  const counted = (xs: SceneItem[]) => list(xs.map((i) => (i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name)));
  const elsewhere = s.places.filter((p) => !p.reachable).map((p) => `${p.name} (on ${p.planet})`);
  return [
    `- Player's character: ${s.actor}`,
    `- Location: ${s.place} (planet ${s.planet})`,
    `- Paths from here: ${list(s.places.filter((p) => p.reachable).map((p) => p.name))}`,
    `- Other known places (not reachable directly from here): ${list(elsewhere)}`,
    `- People here: ${list(s.present)}`,
    `- Carrying: ${counted(s.carrying)}; ${s.credits} credits`,
    `- Things that can be eaten or drunk: ${counted(s.consumables)}`,
    `- On the ground here: ${counted(s.ground)}`,
    `- Creatures to hunt here: ${list(s.creatures.map((c) => c.name))}`,
    `- Can be gathered here: ${list(s.resources.filter((r) => r.method === 'gather').map((r) => r.name))}`,
    `- Can be mined here: ${list(s.resources.filter((r) => r.method === 'mine').map((r) => r.name))}`,
  ].join('\n');
}
