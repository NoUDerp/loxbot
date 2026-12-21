/**
 * A ship's hold (2026-12-21): each ship carries its own cargo, by its own id, so the cargo goes wherever the ship does.
 * Loaded and unloaded at any starport by whoever has the ship on them.
 */
import { getItemDef } from '../db/repositories/itemDefs.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getPlayer } from '../db/repositories/players.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import { getTransit } from '../db/repositories/transits.js';
import type { Db, Holder, TradeItem } from '../types.js';
import { carryLimit, fitting, kg, tooHeavy, unitWeight, weightOf } from './carry.js';
import { emptyHold, holderContents, holdOf, moveInstanceBetween, moveStack } from './inventory.js';
import { canBoardTransit } from './prison.js';

/** What a hold takes when a GM set nothing for the ship's type. */
const DEFAULT_HOLD_G = 10_000_000;

/** `label` tells ships of one name apart: "Scout", "Scout #2", as `/do` does; `name` is the game's own. */
export interface CargoShip { instanceId: number; name: string; label: string; holdG: number }
/** Every ship on them. One whose type has no spec can't fly, but its hold is still theirs to open. */
export function cargoShips(db: Db, userId: string): CargoShip[] {
  const named = new Map<string, number>();
  return listInstances(db, 'player', userId).flatMap((i) => {
    const def = getItemDef(db, i.item_id);
    if (def?.kind !== 'ship') return [];
    const n = (named.get(def.name) ?? 0) + 1;
    named.set(def.name, n);
    return [{ instanceId: i.instance_id, name: def.name, label: n > 1 ? `${def.name} #${n}` : def.name, holdG: getShipSpec(db, i.item_id)?.hold_g ?? DEFAULT_HOLD_G }];
  });
}

/** One thing in a pack or a hold that can be moved: `value` is what a menu or `item:` sends back. */
export interface CargoItem { value: string; label: string; name: string; itemId: string; have: number; ref: TradeItem }
/** What there is to move from a pack or a hold; never a ship out of a pack. */
export function cargoItems(db: Db, from: Holder): CargoItem[] {
  const { stacks, instances } = holderContents(db, from);
  const cargo = (i: { itemId: string }) => from.type === 'ship' || getItemDef(db, i.itemId)?.kind !== 'ship';
  return [
    ...stacks.filter(cargo).map((s): CargoItem => ({ value: `stack:${s.itemId}`, label: `${s.name} (×${s.quantity})`, name: s.name, itemId: s.itemId, have: s.quantity, ref: { kind: 'stack', itemId: s.itemId, qty: s.quantity } })),
    ...instances.filter(cargo)
      .map((i): CargoItem => ({ value: `instance:${i.instanceId}`, label: `${i.name} (unique)`, name: i.name, itemId: i.itemId, have: 1, ref: { kind: 'instance', instanceId: i.instanceId } })),
  ];
}

/** The grams there's room for, moving that way: in the ship's hold, or in their pack. */
export function cargoRoom(db: Db, userId: string, ship: Pick<CargoShip, 'instanceId' | 'holdG'>, dir: 'load' | 'unload'): number {
  return dir === 'load' ? ship.holdG - weightOf(db, holdOf(ship.instanceId)) : carryLimit(db, userId) - weightOf(db, { type: 'player', id: userId });
}

/** Suggestions for `/cargo`'s `item:`: their pack, or what's in any of their ships. */
export function cargoItemChoices(db: Db, userId: string, dir: string, typed: string): { name: string; value: string }[] {
  const from: Holder[] = dir === 'load' ? [{ type: 'player', id: userId }] : cargoShips(db, userId).map((s) => holdOf(s.instanceId));
  const found = new Map<string, CargoItem & { ships: number }>();
  for (const i of from.flatMap((h) => cargoItems(db, h))) {
    const ships = (found.get(i.value)?.ships ?? 0) + 1;
    // Not added up: an amount is taken from one ship.
    found.set(i.value, { ...i, ships, label: ships > 1 ? `${i.name} (in ${ships} ships)` : i.label });
  }
  return [...found.values()]
    .filter((i) => i.name.toLowerCase().includes(typed.trim().toLowerCase()) && i.value.length <= 100) // Discord's limit
    .slice(0, 25).map((i) => ({ name: i.label.slice(0, 100), value: i.value }));
}

/** Why they can't reach any hold now, or null. Being wanted doesn't matter, as for /charter. */
export function cargoProblem(db: Db, userId: string): string | null {
  if (getTransit(db, userId)) return "You can't reach a ship's hold while travelling.";
  if (!canBoardTransit(db, userId)) return "You can't reach a ship's hold while imprisoned.";
  const player = getPlayer(db, userId);
  const at = player?.state === 'active' ? player.current_location_id : null;
  return at && getRoute(db, at) ? null : "You must be at a starport to reach a ship's hold.";
}

export const SHIP_IN_SHIP = "A ship can't be loaded into a ship.";

export interface Moved { name: string; qty: number }
export interface CargoResult { ok: boolean; reason?: string; moved: Moved[]; left: Moved[] }

/**
 * Move cargo between their pack and a ship's hold. Everything, or all there is of one item: as many as fit, and the
 * rest stays where it was. Fewer of an item than there are: that many or none.
 */
export function moveCargo(db: Db, userId: string, shipId: number, dir: 'load' | 'unload', what: TradeItem | 'everything', now: number): CargoResult {
  const refused = (reason: string): CargoResult => ({ ok: false, reason, moved: [], left: [] });
  return db.transaction((): CargoResult => {
    const problem = cargoProblem(db, userId);
    if (problem) return refused(problem);
    const ship = cargoShips(db, userId).find((s) => s.instanceId === shipId);
    if (!ship) return refused("You don't have that ship with you.");

    const load = dir === 'load';
    const pack: Holder = { type: 'player', id: userId };
    const hold = holdOf(shipId);
    const [from, to] = load ? [pack, hold] : [hold, pack];
    const room = () => cargoRoom(db, userId, ship, dir);
    const move = (item: { ref: TradeItem; name: string }, qty: number) => {
      const r = item.ref.kind === 'stack'
        ? moveStack(db, from, to, item.ref.itemId, qty)
        : moveInstanceBetween(db, item.ref.instanceId, from, to, load ? 'loaded' : 'unloaded', now);
      if (!r.ok) throw new Error(r.reason); // read just above, in the same transaction
    };

    const items = cargoItems(db, from);
    if (what === 'everything') {
      if (items.length === 0) return refused(load ? 'You have nothing to load.' : `The ${ship.label}'s hold is empty.`);
      const moved: Moved[] = [];
      const left: Moved[] = [];
      for (const item of items) {
        const n = fitting(room(), unitWeight(db, item.itemId), item.have);
        if (n > 0) { move(item, n); moved.push({ name: item.name, qty: n }); }
        if (n < item.have) left.push({ name: item.name, qty: item.have - n });
      }
      return moved.length ? { ok: true, moved, left } : refused(load ? 'There is no room in the hold.' : "You can't carry any of it.");
    }

    const item = items.find((i) => (what.kind === 'stack' ? i.ref.kind === 'stack' && i.itemId === what.itemId : i.ref.kind === 'instance' && i.ref.instanceId === what.instanceId));
    if (!item) {
      if (load && what.kind === 'instance' && cargoShips(db, userId).some((s) => s.instanceId === what.instanceId)) return refused(SHIP_IN_SHIP);
      return refused(load ? "You don't have that with you." : "That isn't in the hold.");
    }
    const want = what.kind === 'stack' ? what.qty : 1;
    if (want > item.have) return refused(load ? `You only have ${item.have}.` : `There ${item.have === 1 ? 'is' : 'are'} only ${item.have} in the hold.`);
    const unit = unitWeight(db, item.itemId);
    const fit = fitting(room(), unit, want);
    if (fit === 0 || (fit < want && want < item.have)) {
      return refused(load ? `That's ${kg(unit * want)}, and the hold has room for ${kg(Math.max(0, room()))}.` : tooHeavy(unit * want, room()));
    }
    move(item, fit);
    // Said whenever there's no room for one more, whatever number they gave.
    const stays = fitting(room(), unit, 1) ? 0 : item.have - fit;
    return { ok: true, moved: [{ name: item.name, qty: fit }], left: stays > 0 ? [{ name: item.name, qty: stays }] : [] };
  })();
}

/** After a GM redefines or removes an item type: ships that aren't ships any more leave their cargo with whatever holds them. */
export function settleItemType(db: Db, itemId: string): void {
  if (getItemDef(db, itemId)?.kind === 'ship') return;
  db.transaction(() => {
    for (const id of db.prepare('SELECT instance_id FROM item_instances WHERE item_id = ?').pluck().all(itemId) as number[]) emptyHold(db, id);
  })();
}
