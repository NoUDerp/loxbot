import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack, listStacks, setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance, deleteInstance, getInstance, listInstances, moveInstance, setInstanceHistory } from '../db/repositories/itemInstances.js';
import { getPlayer } from '../db/repositories/players.js';
import { howManyFit, ifCarried, refuseTooHeavy } from './carry.js';
import type { Db, Holder } from '../types.js';

export function appendHistory(history: string, event: { event: string; at: number }): string {
  const events = JSON.parse(history) as unknown[];
  events.push(event);
  return JSON.stringify(events);
}

/** Put new items with a holder, whatever they weigh: a caller handing them to a player checks that first (`carry.ts`). */
export function giveItem(db: Db, holder: Holder, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const def = getItemDef(db, itemId);
  if (!def) return { ok: false, reason: `No such item "${itemId}".` };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (def.is_unique === 1) {
    for (let i = 0; i < qty; i++) {
      createInstance(db, itemId, holder.type, holder.id, appendHistory('[]', { event: 'created', at: now }));
    }
    return { ok: true };
  }
  const current = getStack(db, holder.type, holder.id, itemId)?.quantity ?? 0;
  setStackQuantity(db, holder.type, holder.id, itemId, current + qty);
  return { ok: true };
}

/** A ship's hold, by the ship's own id. */
export const holdOf = (shipId: number): Holder => ({ type: 'ship', id: String(shipId) });
const isLoaded = (db: Db, shipId: number): boolean => listStacks(db, 'ship', String(shipId)).length + listInstances(db, 'ship', String(shipId)).length > 0;

/** Leave a ship's cargo with whatever holds the ship, whatever it weighs: before the ship goes (2026-12-21). */
export function emptyHold(db: Db, shipId: number): void {
  const ship = getInstance(db, shipId);
  if (!ship) return;
  const hold = holdOf(shipId);
  const to = { type: ship.holder_type, id: ship.holder_id } as Holder;
  for (const s of listStacks(db, hold.type, hold.id)) moveStack(db, hold, to, s.item_id, s.quantity);
  for (const i of listInstances(db, hold.type, hold.id)) moveInstance(db, i.instance_id, to.type, to.id);
}

/**
 * Why a recipe or a shop can't have so many of an item, or null (2026-12-21): it would take a ship with cargo in its
 * hold. An empty one of the same type is used first.
 */
export function loadedProblem(db: Db, holder: Holder, itemId: string, qty: number): string | null {
  const own = listInstances(db, holder.type, holder.id).filter((i) => i.item_id === itemId);
  const empty = own.filter((i) => !isLoaded(db, i.instance_id)).length;
  return own.length >= qty && empty < qty ? `Empty the ${getItemDef(db, itemId)?.name ?? itemId}'s hold first.` : null;
}

/** Take items out of the world. A loaded ship goes last, and leaves its cargo with the holder. */
export function takeItem(db: Db, holder: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const def = getItemDef(db, itemId);
  if (!def) return { ok: false, reason: `No such item "${itemId}".` };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (def.is_unique === 1) {
    const owned = listInstances(db, holder.type, holder.id).filter((i) => i.item_id === itemId);
    if (owned.length < qty) return { ok: false, reason: 'Not enough of that item.' };
    const going = [...owned.filter((i) => !isLoaded(db, i.instance_id)), ...owned.filter((i) => isLoaded(db, i.instance_id))].slice(0, qty);
    db.transaction(() => {
      for (const i of going) { emptyHold(db, i.instance_id); deleteInstance(db, i.instance_id); }
    })();
    return { ok: true };
  }
  const current = getStack(db, holder.type, holder.id, itemId)?.quantity ?? 0;
  if (current < qty) return { ok: false, reason: 'Not enough of that item.' };
  setStackQuantity(db, holder.type, holder.id, itemId, current - qty);
  return { ok: true };
}

export function holderContents(
  db: Db,
  holder: Holder,
): {
  stacks: { itemId: string; quantity: number; name: string; rarity: string }[];
  instances: { instanceId: number; itemId: string; name: string; rarity: string }[];
} {
  const stacks = listStacks(db, holder.type, holder.id).map((s) => {
    const def = getItemDef(db, s.item_id);
    return { itemId: s.item_id, quantity: s.quantity, name: def?.name ?? s.item_id, rarity: def?.rarity ?? 'common' };
  });
  const instances = listInstances(db, holder.type, holder.id).map((i) => {
    const def = getItemDef(db, i.item_id);
    return { instanceId: i.instance_id, itemId: i.item_id, name: def?.name ?? i.item_id, rarity: def?.rarity ?? 'common' };
  });
  return { stacks, instances };
}

function playerLocation(db: Db, userId: string): string | null {
  const player = getPlayer(db, userId);
  return player && player.state === 'active' ? player.current_location_id : null;
}

export function moveStack(db: Db, from: Holder, to: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const have = getStack(db, from.type, from.id, itemId)?.quantity ?? 0;
  if (qty <= 0 || have < qty) return { ok: false, reason: 'You do not have that many.' };
  db.transaction(() => {
    setStackQuantity(db, from.type, from.id, itemId, have - qty);
    const dest = getStack(db, to.type, to.id, itemId)?.quantity ?? 0;
    setStackQuantity(db, to.type, to.id, itemId, dest + qty);
  })();
  return { ok: true };
}

/** What taking from a stack did: how many were taken, and how many stay because they have no room for even one more. */
export interface Taken { ok: boolean; reason?: string; qty?: number; left?: number }

/**
 * Take from a stack on the ground or on a corpse (2026-12-21). Asked for all there is, as many as they can carry;
 * asked for fewer, that many or none: it's a number they meant.
 */
export function takeStack(db: Db, from: Holder, userId: string, itemId: string, qty: number): Taken {
  const have = getStack(db, from.type, from.id, itemId)?.quantity ?? 0;
  if (have === 0) return { ok: false, reason: "It isn't here any more." };
  if (qty > have) return { ok: false, reason: `There ${have === 1 ? 'is' : 'are'} only ${have}.` };
  const fit = qty === have ? howManyFit(db, userId, itemId, qty) : qty;
  const take = fit || qty; // none fit: tried whole, for the refusal's numbers
  const r = ifCarried(db, [userId], () => moveStack(db, from, { type: 'player', id: userId }, itemId, take), refuseTooHeavy);
  return r.ok ? { ok: true, qty: take, left: howManyFit(db, userId, itemId, 1) ? 0 : have - take } : r;
}

export function dropStack(db: Db, userId: string, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to drop items.' };
  const have = getStack(db, 'player', userId, itemId)?.quantity ?? 0;
  if (have > 0 && qty > have) return { ok: false, reason: `You only have ${have}.` };
  return moveStack(db, { type: 'player', id: userId }, { type: 'location', id: loc }, itemId, qty);
}

export function pickUpStack(db: Db, userId: string, itemId: string, qty: number): Taken {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to pick up items.' };
  return takeStack(db, { type: 'location', id: loc }, userId, itemId, qty);
}

export function moveInstanceBetween(db: Db, instanceId: number, from: Holder, to: Holder, event: string, now: number): { ok: boolean; reason?: string } {
  const inst = getInstance(db, instanceId);
  if (!inst || inst.holder_type !== from.type || inst.holder_id !== from.id) {
    return { ok: false, reason: 'That item is not here.' };
  }
  db.transaction(() => {
    moveInstance(db, instanceId, to.type, to.id);
    setInstanceHistory(db, instanceId, appendHistory(inst.history, { event, at: now }));
  })();
  return { ok: true };
}

export function dropInstance(db: Db, userId: string, instanceId: number, now: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to drop items.' };
  return moveInstanceBetween(db, instanceId, { type: 'player', id: userId }, { type: 'location', id: loc }, 'dropped', now);
}

export function pickUpInstance(db: Db, userId: string, instanceId: number, now: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to pick up items.' };
  return ifCarried(db, [userId], () => moveInstanceBetween(db, instanceId, { type: 'location', id: loc }, { type: 'player', id: userId }, 'picked_up', now), refuseTooHeavy);
}
