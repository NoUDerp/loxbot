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

export interface CargoShip { instanceId: number; name: string; holdG: number }
/** Every ship on them. One whose type has no spec can't fly, but its hold is still theirs to open. */
export function cargoShips(db: Db, userId: string): CargoShip[] {
  return listInstances(db, 'player', userId).flatMap((i) => {
    const def = getItemDef(db, i.item_id);
    return def?.kind === 'ship' ? [{ instanceId: i.instance_id, name: def.name, holdG: getShipSpec(db, i.item_id)?.hold_g ?? DEFAULT_HOLD_G }] : [];
  });
}

/** Why they can't reach any hold now, or null. Being wanted doesn't matter, as for /charter. */
export function cargoProblem(db: Db, userId: string): string | null {
  if (getTransit(db, userId)) return "You can't reach a ship's hold while travelling.";
  if (!canBoardTransit(db, userId)) return "You can't reach a ship's hold while imprisoned.";
  const player = getPlayer(db, userId);
  const at = player?.state === 'active' ? player.current_location_id : null;
  return at && getRoute(db, at) ? null : "You must be at a starport to reach a ship's hold.";
}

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
    const room = () => (load ? ship.holdG - weightOf(db, hold) : carryLimit(db, userId) - weightOf(db, pack));
    const move = (item: { ref: TradeItem; name: string }, qty: number) => {
      const r = item.ref.kind === 'stack'
        ? moveStack(db, from, to, item.ref.itemId, qty)
        : moveInstanceBetween(db, item.ref.instanceId, from, to, load ? 'loaded' : 'unloaded', now);
      if (!r.ok) throw new Error(r.reason); // read just above, in the same transaction
    };

    const { stacks, instances } = holderContents(db, from);
    const items = [
      ...stacks.map((s) => ({ ref: { kind: 'stack', itemId: s.itemId, qty: s.quantity } as TradeItem, itemId: s.itemId, name: s.name, have: s.quantity })),
      ...instances.map((i) => ({ ref: { kind: 'instance', instanceId: i.instanceId } as TradeItem, itemId: i.itemId, name: i.name, have: 1 })),
    ];
    const isShip = (itemId: string) => getItemDef(db, itemId)?.kind === 'ship';

    if (what === 'everything') {
      const movable = items.filter((i) => !load || !isShip(i.itemId));
      if (movable.length === 0) return refused(load ? 'You have nothing to load.' : `The ${ship.name}'s hold is empty.`);
      const moved: Moved[] = [];
      const left: Moved[] = [];
      for (const item of movable) {
        const n = fitting(room(), unitWeight(db, item.itemId), item.have);
        if (n > 0) { move(item, n); moved.push({ name: item.name, qty: n }); }
        if (n < item.have) left.push({ name: item.name, qty: item.have - n });
      }
      return moved.length ? { ok: true, moved, left } : refused(load ? 'There is no room in the hold.' : "You can't carry any of it.");
    }

    const item = items.find((i) => (what.kind === 'stack' ? i.ref.kind === 'stack' && i.itemId === what.itemId : i.ref.kind === 'instance' && i.ref.instanceId === what.instanceId));
    if (!item) return refused(load ? "You don't have that with you." : "That isn't in the hold.");
    if (load && isShip(item.itemId)) return refused("A ship can't be loaded into a ship.");
    const want = what.kind === 'stack' ? what.qty : 1;
    if (want > item.have) return refused(load ? `You only have ${item.have}.` : `There ${item.have === 1 ? 'is' : 'are'} only ${item.have} in the hold.`);
    const unit = unitWeight(db, item.itemId);
    const fit = fitting(room(), unit, want);
    if (fit === 0 || (fit < want && want < item.have)) {
      return refused(load ? `That's ${kg(unit * want)}, and the hold has room for ${kg(Math.max(0, room()))}.` : tooHeavy(unit * want, room()));
    }
    move(item, fit);
    return { ok: true, moved: [{ name: item.name, qty: fit }], left: fit < want ? [{ name: item.name, qty: want - fit }] : [] };
  })();
}

/** After a GM redefines or removes an item type: ships that aren't ships any more leave their cargo with whatever holds them. */
export function settleItemType(db: Db, itemId: string): void {
  if (getItemDef(db, itemId)?.kind === 'ship') return;
  db.transaction(() => {
    for (const id of db.prepare('SELECT instance_id FROM item_instances WHERE item_id = ?').pluck().all(itemId) as number[]) emptyHold(db, id);
  })();
}
