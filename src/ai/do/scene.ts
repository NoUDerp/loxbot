/**
 * What the `/do` interpreter is shown, built from live game state. Every name
 * maps back to the game's own id, so a tool call can be checked against what
 * really exists — and is checked again when the action runs.
 */
import { isGamblingLocation } from '../../db/repositories/config.js';
import { getItemDef, listItemDefs } from '../../db/repositories/itemDefs.js';
import { getLocation, listActiveLocations } from '../../db/repositories/locations.js';
import { getConsumableEffect } from '../../db/repositories/mood.js';
import { listDiscoveries } from '../../db/repositories/playerDiscoveries.js';
import { getBalance, getPlayer, listActivePlayersAt } from '../../db/repositories/players.js';
import type { Db } from '../../types.js';
import { availableEncounters } from '../../world/encounters.js';
import { holderContents } from '../../world/inventory.js';
import { isWanted } from '../../world/law.js';
import { shopListing } from '../../world/market.js';
import { availableResources, biomeResourceFor } from '../../world/mining.js';
import { reachableForPlayer } from '../../world/prison.js';

export type ItemRef = { kind: 'stack'; itemId: string } | { kind: 'instance'; instanceId: number };
/** `name` is the label the model picks from (made unique); `display` is the game's own name, for what players read. */
export interface SceneItem { name: string; display: string; ref: ItemRef; quantity: number }
export interface ScenePlace { name: string; display: string; id: string; planet: string; reachable: boolean }
/** A character here. `name` is the character's name; `label` is what the model picks from (made unique). */
export interface ScenePerson { name: string; userId: string; label: string; wanted: boolean }
/** An item at the shop here, at its current price (credits each), with whole items in stock. `name` is the model's (unique) label; `display` the game's name. */
export interface ShopEntry { name: string; display: string; itemId: string; price: number; stock: number }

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
  /** The same characters with their players' ids (for their profiles and the risky actions); `present` stays names only for the prompts. */
  people?: ScenePerson[];
  carrying: SceneItem[];
  ground: SceneItem[];
  /** The carried stacks that can be eaten or drunk. */
  consumables: SceneItem[];
  credits: number;
  creatures: { name: string; id: string }[];
  resources: { name: string; itemId: string; method: 'gather' | 'mine' }[];
  /** What the shop here sells (in stock or not), and what it buys of what the player carries (stacks only). */
  forSale: ShopEntry[];
  buying: ShopEntry[];
  gambling: boolean;
  /** Every stackable item the game knows, for a trade's wanted side — never another character's inventory. */
  allItems: { name: string; display: string; itemId: string }[];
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

const byId = (i: { name: string; itemId: string }) => `${i.name} (${i.itemId})`;

/** Characters who share a name are labelled "Vael (1)", "Vael (2)": the bare name then matches neither. */
function people(db: Db, others: { user_id: string; character_name: string }[], now: number): ScenePerson[] {
  const counts = new Map<string, number>();
  for (const o of others) counts.set(o.character_name, (counts.get(o.character_name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return others.map((o) => {
    const n = (seen.get(o.character_name) ?? 0) + 1;
    seen.set(o.character_name, n);
    const label = (counts.get(o.character_name) ?? 0) > 1 ? `${o.character_name} (${n})` : o.character_name;
    return { name: o.character_name, userId: o.user_id, label, wanted: isWanted(db, o.user_id, now) };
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
  // Settles the shop's stock, as /buy's listing does.
  const shop = shopListing(db, here.id, now);
  const carried = new Set(carrying.flatMap((i) => (i.ref.kind === 'stack' ? [i.ref.itemId] : [])));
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
    people: people(db, others, now),
    carrying,
    ground: items(db, { type: 'location', id: here.id }),
    consumables: carrying.filter((i) => i.ref.kind === 'stack' && getConsumableEffect(db, i.ref.itemId)),
    credits: getBalance(db, userId),
    creatures: availableEncounters(db, userId, 'monster', now).map((e) => ({ name: e.name, id: e.id })),
    resources,
    // Stock is fractional while it restocks: only whole items can be bought.
    forSale: uniqueNames(shop.filter((e) => e.buyAvailable && e.stock >= 1).map((e) => ({ name: e.name, display: e.name, itemId: e.itemId, price: e.buyPrice, stock: Math.floor(e.stock) })), byId),
    buying: uniqueNames(shop.filter((e) => e.sellAvailable && carried.has(e.itemId)).map((e) => ({ name: e.name, display: e.name, itemId: e.itemId, price: e.sellPrice, stock: Math.floor(e.stock) })), byId),
    gambling: isGamblingLocation(db, here.id),
    // A trade asks for a stack (executeTrade), so unique items can't be asked for.
    allItems: uniqueNames(listItemDefs(db).filter((d) => !d.is_unique).map((d) => ({ name: d.name, display: d.name, itemId: d.id })), byId),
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
    `- People here: ${list(s.people ? s.people.map((p) => (p.wanted ? `${p.label} (wanted)` : p.label)) : s.present)}`,
    `- Carrying: ${counted(s.carrying)}; ${s.credits} credits`,
    `- Things that can be eaten or drunk: ${counted(s.consumables)}`,
    `- On the ground here: ${counted(s.ground)}`,
    `- Creatures to hunt here: ${list(s.creatures.map((c) => c.name))}`,
    `- Can be gathered here: ${list(s.resources.filter((r) => r.method === 'gather').map((r) => r.name))}`,
    `- Can be mined here: ${list(s.resources.filter((r) => r.method === 'mine').map((r) => r.name))}`,
    `- For sale here: ${list(s.forSale.map((e) => `${e.name} (${e.price} credits each, ${e.stock} in stock)`))}`,
    `- The shop here buys: ${list(s.buying.map((e) => `${e.name} (${e.price} credits each)`))}`,
    `- Gambling here: ${s.gambling ? 'coin flip, dice' : 'none'}`,
  ].join('\n');
}
