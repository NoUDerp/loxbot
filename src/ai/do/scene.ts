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
import type { Db, Holder } from '../../types.js';
import { listCorpsesAt } from '../../db/repositories/corpses.js';
import { listRoomKeys, listRoomsAt, listRoomsOwnedAt } from '../../db/repositories/rooms.js';
import { canEnterRoom, ROOM_NAME_MAX } from '../../world/rooms.js';
import { currentRoom } from '../../world/roomPresence.js';
import { cargoProblem, cargoShips } from '../../world/cargo.js';
import { charterableDestinations, ownedShips, type OwnedShip } from '../../world/charter.js';
import { availableRecipes, recipeParts } from '../../world/crafting.js';
import { availableEncounters } from '../../world/encounters.js';
import { holderContents, holdOf } from '../../world/inventory.js';
import { getWantedStatus, isWanted } from '../../world/law.js';
import { shopListing } from '../../world/market.js';
import { availableResources, biomeResourceFor } from '../../world/mining.js';
import { reachableForPlayer } from '../../world/prison.js';
import { boardingFlightForRoute, otherStarports, upcomingDestination } from '../../world/transit.js';
import { starportName } from '../../world/departures.js';
import { listStarports } from '../../db/repositories/transitRoutes.js';
import { listPassengers } from '../../db/repositories/flights.js';
import { getBooking } from '../../db/repositories/shuttleBookings.js';

export type ItemRef = { kind: 'stack'; itemId: string } | { kind: 'instance'; instanceId: number };
/** `name` is the label the model picks from (made unique); `display` is the game's own name, for what players read. */
export interface SceneItem { name: string; display: string; ref: ItemRef; quantity: number }
export interface ScenePlace { name: string; display: string; id: string; planet: string; reachable: boolean }
/** A character here. `name` is the character's name; `label` is what the model picks from (made unique). */
export interface ScenePerson { name: string; userId: string; label: string; wanted: boolean }
/**
 * A dead character's remains here, with what they still hold (2026-12-18, `/do`
 * loot). `label` is what the model picks ("remains of Doran", "your own
 * remains"; numbered when two share it); `owner` the dead character's name.
 */
export interface SceneRemains { label: string; corpseId: number; owner: string; own: boolean; items: SceneItem[] }
/** One of the player's own ships; `label` is what the model picks (numbered when two share a name). */
export type SceneShip = OwnedShip & { label: string };
/** A ship whose hold can be reached here (2026-12-21), and what's in it: each item under its name in `SceneCargo.stowed`. */
export interface SceneCargoShip { instanceId: number; name: string; label: string; hold: SceneItem[] }
/** What can go into the holds here, and all that is in them (an item in two ships once, with how many in both). */
export interface SceneCargo { ships: SceneCargoShip[]; loadable: SceneItem[]; stowed: SceneItem[] }
/** An item at the shop here, at its current price (credits each), with whole items in stock. `name` is the model's (unique) label; `display` the game's name. */
export interface ShopEntry { name: string; display: string; itemId: string; price: number; stock: number }

/**
 * At a starport (2026-12-17): its shuttle, for booking a seat with `/do`.
 * Starport names are public there (the departures board shows them), so they
 * aren't limited to places the player has found.
 */
export interface SceneShuttle {
  routeId: string;
  /** Where the shuttle boarding now flies, else the next one; null: nowhere yet. */
  next: { id: string; name: string } | null;
  boarding: boolean;
  /** Every other starport: what a player may name. */
  destinations: { id: string; name: string }[];
  /** The player's own seat here: on the shuttle boarding now, or booked on the next. */
  seat: 'aboard' | 'booked' | null;
}

export interface DoScene {
  userId: string;
  actor: string;
  locationId: string;
  /**
   * Where its lines go and its earlier lines come from (2026-12-20): the room's thread when the character is in a
   * private room, else the place's channel (a location's id is its channel's).
   */
  channelId: string;
  /** The private room the character is in (2026-12-20): the same place, but its own people, and indoors only. */
  room?: { threadId: string; name: string };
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
  /** Present only at a starport. */
  shuttle?: SceneShuttle;
  /** Remains here with something in them (2026-12-18). */
  remains: SceneRemains[];
  /** Recipes that can be made here, whether or not the inputs are carried (2026-12-18). */
  recipes: { name: string; display: string; recipeId: string; inputs: string; outputs: string }[];
  /** Ruins here to pillage (2026-12-18). */
  ruins: { name: string; id: string }[];
  /** At a starport, owning a ship (2026-12-18, `/do` charter): where they can fly it, and their ships. */
  charter?: { destinations: { id: string; name: string }[]; ships: SceneShip[] };
  /** At a starport with a ship (2026-12-21): its hold can be loaded and unloaded. Not in a private room, nor imprisoned. */
  cargo?: SceneCargo;
  /** They have a ship, wherever they are (2026-12-21): what's in it can be looked up. */
  ownsShip?: true;
  /** Private rooms here (2026-12-18, `/do` room): the player's own, with who holds a key, and those they may enter. */
  rooms: { owned: { threadId: string; name: string; keyHolders: ScenePerson[] } | null; enterable: { threadId: string; name: string }[] };
  /** The player's own wanted status, if any (2026-12-18, `/do` pay_fine). */
  wanted: { crime: string; fine: number; finable: boolean } | null;
}

function shuttleAt(db: Db, userId: string, hereId: string): SceneShuttle | undefined {
  const route = listStarports(db).find((r) => r.hub_location_id === hereId);
  if (!route) return undefined;
  // With the planet where two share a name, as the board says them; unique, as a tool's enum must be (review, 2026-12-17).
  const destinations = uniqueNames(otherStarports(db, route.id).map((r) => ({ id: r.hub_location_id, name: starportName(db, r.hub_location_id) })), (d) => d.name);
  const named = (id: string) => destinations.find((d) => d.id === id) ?? { id, name: starportName(db, id) };
  const boarding = !!boardingFlightForRoute(db, route.id);
  const nextId = boarding ? route.dest_location_id : upcomingDestination(db, route);
  const booking = getBooking(db, userId);
  const seat = boarding && listPassengers(db, route.id).includes(userId) ? 'aboard'
    : booking?.route_id === route.id && booking.dest_location_id === nextId ? 'booked' : null;
  return {
    routeId: route.id,
    next: nextId ? named(nextId) : null,
    boarding,
    destinations,
    seat,
  };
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

function held(db: Db, holder: Holder): SceneItem[] {
  const { stacks, instances } = holderContents(db, holder);
  return [
    ...stacks.map((s) => ({ name: s.name, display: s.name, ref: { kind: 'stack', itemId: s.itemId } as ItemRef, quantity: s.quantity })),
    ...instances.map((i) => ({ name: i.name, display: i.name, ref: { kind: 'instance', instanceId: i.instanceId } as ItemRef, quantity: 1 })),
  ];
}
const namedApart = (list: SceneItem[]) => uniqueNames(list, (i) => (i.ref.kind === 'instance' ? `${i.name} (unique)` : i.name));
const items = (db: Db, holder: Holder): SceneItem[] => namedApart(held(db, holder));

export const sameItem = (a: ItemRef, b: ItemRef): boolean =>
  (a.kind === 'stack' ? b.kind === 'stack' && a.itemId === b.itemId : b.kind === 'instance' && a.instanceId === b.instanceId);

/** Their ships whose holds can be reached here, with one set of names for all that is in them; else undefined. */
function cargoAt(db: Db, userId: string, carrying: SceneItem[]): SceneCargo | undefined {
  const ships = cargoShips(db, userId);
  if (ships.length === 0 || cargoProblem(db, userId)) return undefined;
  const holds = ships.map((s) => held(db, holdOf(s.instanceId)));
  const all: SceneItem[] = [];
  for (const i of holds.flat()) {
    const same = all.find((x) => sameItem(x.ref, i.ref));
    if (same) same.quantity += i.quantity;
    else all.push({ ...i });
  }
  const stowed = namedApart(all);
  const nameOf = (i: SceneItem) => stowed.find((x) => sameItem(x.ref, i.ref))!.name;
  return {
    ships: ships.map((s, n) => ({ instanceId: s.instanceId, name: s.name, label: s.label, hold: holds[n].map((i) => ({ ...i, name: nameOf(i) })) })),
    // A ship can't go into a ship.
    loadable: carrying.filter((i) => i.ref.kind === 'stack' || !ships.some((s) => sameItem(i.ref, { kind: 'instance', instanceId: s.instanceId }))),
    stowed,
  };
}

/** The player's room here (with its key holders, wherever they are) and the rooms here they may enter. */
function roomsAt(db: Db, userId: string, locationId: string, now: number, inside: string | null): DoScene['rooms'] {
  const own = listRoomsOwnedAt(db, userId, locationId)[0];
  const holders = own ? listRoomKeys(db, own.thread_id).filter((id) => id !== userId).flatMap((id) => {
    const p = getPlayer(db, id);
    return p ? [{ user_id: id, character_name: p.character_name }] : [];
  }) : [];
  return {
    owned: own ? { threadId: own.thread_id, name: own.name, keyHolders: people(db, holders, now) } : null,
    // Not the room they're in (2026-12-20).
    enterable: uniqueNames(listRoomsAt(db, locationId).filter((r) => r.thread_id !== inside && canEnterRoom(db, userId, r, locationId).ok).map((r) => ({ name: r.name, threadId: r.thread_id })), (r) => r.name),
  };
}

/** Their own ships and the starports they can fly them to, at a starport; else undefined. */
function charterAt(db: Db, userId: string): DoScene['charter'] {
  const ships = ownedShips(db, userId);
  const dests = charterableDestinations(db, userId);
  if (ships.length === 0 || dests.length === 0) return undefined;
  return {
    destinations: uniqueNames(dests.map((d) => ({ id: d.id, name: starportName(db, d.id) })), (d) => d.name),
    // Two of the same ship read "Scout" and "Scout #2"; `name` stays the game's.
    ships: uniqueNames(ships.map((sh) => ({ name: sh.name, sh })), (x) => x.name).map((x) => ({ ...x.sh, label: x.name })),
  };
}

/** Remains here that still hold something: the player's own, or "remains of <name>", numbered when two share a label. */
function remainsAt(db: Db, userId: string, locationId: string): SceneRemains[] {
  const found = listCorpsesAt(db, locationId).flatMap((c) => {
    const held = items(db, { type: 'corpse', id: String(c.id) });
    if (held.length === 0) return [];
    const own = c.owner_id === userId;
    const owner = getPlayer(db, c.owner_id)?.character_name ?? 'someone';
    return [{ name: own ? 'your own remains' : `remains of ${owner}`, corpseId: c.id, owner, own, items: held }];
  });
  return uniqueNames(found, (r) => r.name).map(({ name, ...r }) => ({ label: name, ...r }));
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
  // A private room is a place of its own within the place (2026-12-20): only those in the same room, or in the
  // main area, are here; and in a room, nothing of the main area (its ground, shop, wildlife…) is.
  const room = currentRoom(db, userId);
  const inside = room?.thread_id ?? null;
  const indoors = inside !== null;
  const others = listActivePlayersAt(db, here.id)
    .filter((p) => p.user_id !== userId && (currentRoom(db, p.user_id)?.thread_id ?? null) === inside);
  const carrying = items(db, { type: 'player', id: userId });
  // Settles the shop's stock, as /buy's listing does.
  const shop = shopListing(db, here.id, now);
  const carried = new Set(carrying.flatMap((i) => (i.ref.kind === 'stack' ? [i.ref.itemId] : [])));
  const resources = (['gather', 'mine'] as const).flatMap((method) =>
    availableResources(db, here.id, method)
      .filter((r) => biomeResourceFor(db, here.id, r.item_id))
      .map((r) => ({ name: getItemDef(db, r.item_id)?.name ?? r.item_id, itemId: r.item_id, method })),
  );
  const none = <T>(xs: T[]): T[] => (indoors ? [] : xs);
  return {
    userId,
    actor: player.character_name,
    locationId: here.id,
    channelId: inside ?? here.id,
    ...(room ? { room: { threadId: room.thread_id, name: room.name } } : {}),
    place: here.name,
    planet: titleCase(here.planet),
    places,
    present: others.map((p) => p.character_name),
    people: people(db, others, now),
    carrying,
    ground: none(items(db, { type: 'location', id: here.id })),
    consumables: carrying.filter((i) => i.ref.kind === 'stack' && getConsumableEffect(db, i.ref.itemId)),
    credits: getBalance(db, userId),
    creatures: none(availableEncounters(db, userId, 'monster', now).map((e) => ({ name: e.name, id: e.id }))),
    resources: none(resources),
    // Stock is fractional while it restocks: only whole items can be bought.
    forSale: none(uniqueNames(shop.filter((e) => e.buyAvailable && e.stock >= 1).map((e) => ({ name: e.name, display: e.name, itemId: e.itemId, price: e.buyPrice, stock: Math.floor(e.stock) })), byId)),
    buying: none(uniqueNames(shop.filter((e) => e.sellAvailable && carried.has(e.itemId)).map((e) => ({ name: e.name, display: e.name, itemId: e.itemId, price: e.sellPrice, stock: Math.floor(e.stock) })), byId)),
    gambling: !indoors && isGamblingLocation(db, here.id),
    // A trade asks for a stack (executeTrade), so unique items can't be asked for.
    allItems: uniqueNames(listItemDefs(db).filter((d) => !d.is_unique).map((d) => ({ name: d.name, display: d.name, itemId: d.id })), byId),
    ...((shuttle) => (shuttle && !indoors ? { shuttle } : {}))(shuttleAt(db, userId, here.id)),
    remains: none(remainsAt(db, userId, here.id)),
    recipes: none(uniqueNames(availableRecipes(db, userId).map((r) => {
      const { inputs, outputs } = recipeParts(db, r.id);
      return { name: r.name, display: r.name, recipeId: r.id, inputs, outputs };
    }), (r) => `${r.name} (${r.outputs})`)),
    ruins: none(availableEncounters(db, userId, 'ruin', now).map((e) => ({ name: e.name, id: e.id }))),
    ...((charter) => (charter && !indoors ? { charter } : {}))(charterAt(db, userId)),
    ...((cargo) => (cargo && !indoors ? { cargo } : {}))(cargoAt(db, userId, carrying)),
    ...(cargoShips(db, userId).length ? { ownsShip: true as const } : {}),
    rooms: roomsAt(db, userId, here.id, now, inside),
    wanted: ((w) => (w ? { crime: w.crime, fine: w.fine, finable: !!w.finable } : null))(getWantedStatus(db, userId, now)),
  };
}

/** The scene's shuttle line, at a starport only (so the scene elsewhere reads as before). */
function shuttleLine(s: SceneShuttle): string {
  const others = s.destinations.map((d) => d.name).join(', ');
  if (!s.next) return '- Shuttle from this starport: no other starports to fly to yet.';
  const seat = s.seat === 'aboard' ? ' The player has a seat on it.' : s.seat === 'booked' ? ' The player has a seat booked on it.' : '';
  return `- Shuttle from this starport: the next one flies to ${s.next.name}${s.boarding ? ' (boarding now)' : ''}; it serves the other starports in turn (${others}).${seat}`;
}

/** The scene as the interpreter reads it. */
export function sceneText(s: DoScene): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');
  const counted = (xs: SceneItem[]) => list(xs.map((i) => (i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name)));
  const elsewhere = s.places.filter((p) => !p.reachable).map((p) => `${p.name} (on ${p.planet})`);
  return [
    `- Player's character: ${s.actor}`,
    // Never the room's name: it's a player's unscreened words (2026-12-20).
    `- Location: ${s.room ? 'a private room at ' : ''}${s.place} (planet ${s.planet})`,
    // Paid check (2026-12-20): "head back out to the main hall" became a move to another place, and "drop my ore" a
    // roleplay of dropping it. Only in a room, so the scene elsewhere reads as before.
    ...(s.room ? [`- Outside this room: the rest of ${s.place}. Going back out there (out of the room, to the main area or hall) is leaving the room, never a move. Nothing can be dropped in the room.`] : []),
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
    ...(s.shuttle ? [shuttleLine(s.shuttle)] : []),
    // Only where there are some (2026-12-18), so the scene elsewhere reads as before.
    ...(s.remains.length ? [`- Remains here: ${s.remains.map((r) => `${r.label} (holding ${counted(r.items)})`).join('; ')}`] : []),
    ...(s.recipes.length ? [`- Can be crafted here: ${s.recipes.map((r) => `${r.name} (${r.inputs} → ${r.outputs})`).join('; ')}`] : []),
    ...(s.ruins.length ? [`- Ruins to pillage here: ${list(s.ruins.map((r) => r.name))}`] : []),
    ...(s.charter ? [`- The player's own ship${s.charter.ships.length > 1 ? 's' : ''}: ${s.charter.ships.map((sh) => sh.label).join(', ')} (can fly to ${s.charter.destinations.map((d) => d.name).join(', ')})`] : []),
    ...(s.cargo ? s.cargo.ships.map((sh) => `- In the hold of the player's own ship ${sh.label}, docked here: ${sh.hold.length ? counted(sh.hold) : 'nothing'}`) : []),
    ...(s.rooms.owned ? [`- The player's own room here: ${Array.from(s.rooms.owned.name).slice(0, ROOM_NAME_MAX).join('')} (keys held by: ${list(s.rooms.owned.keyHolders.map((p) => p.label))})`] : []),
    // Other players' room names are their unscreened words: never given to the AI (review, 2026-12-18).
    ...(s.rooms.enterable.some((r) => r.threadId !== s.rooms.owned?.threadId) ? ['- The player holds a key to a private room here that someone else owns (its name is not given; the game asks which)'] : []),
    ...(s.wanted ? [`- The player is wanted for ${s.wanted.crime} (${s.wanted.finable ? `a fine of ${s.wanted.fine} credits settles it` : 'no fine can settle it'})`] : []),
  ].join('\n');
}
