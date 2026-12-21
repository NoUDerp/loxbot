import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack, listStacks, setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance, deleteInstance, getInstance, listInstances, moveInstance, setInstanceHistory } from '../db/repositories/itemInstances.js';
import { getPlayer } from '../db/repositories/players.js';
import type { Db, Holder } from '../types.js';

export function appendHistory(history: string, event: { event: string; at: number }): string {
  const events = JSON.parse(history) as unknown[];
  events.push(event);
  return JSON.stringify(events);
}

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
  const next = current + qty;
  if (def.max_stack > 0 && next > def.max_stack) {
    return { ok: false, reason: `That would exceed the max stack of ${def.max_stack}.` };
  }
  setStackQuantity(db, holder.type, holder.id, itemId, next);
  return { ok: true };
}

/** How many more of an item a holder can take: no end without a stack limit, none of an item that doesn't exist. */
export function roomFor(db: Db, holder: Holder, itemId: string): number {
  const def = getItemDef(db, itemId);
  if (!def) return 0;
  if (def.is_unique === 1 || def.max_stack <= 0) return Infinity;
  return Math.max(0, def.max_stack - (getStack(db, holder.type, holder.id, itemId)?.quantity ?? 0));
}

export function takeItem(db: Db, holder: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const def = getItemDef(db, itemId);
  if (!def) return { ok: false, reason: `No such item "${itemId}".` };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (def.is_unique === 1) {
    const owned = listInstances(db, holder.type, holder.id).filter((i) => i.item_id === itemId);
    if (owned.length < qty) return { ok: false, reason: 'Not enough of that item.' };
    for (let i = 0; i < qty; i++) deleteInstance(db, owned[i].instance_id);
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

export function dropStack(db: Db, userId: string, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to drop items.' };
  return moveStack(db, { type: 'player', id: userId }, { type: 'location', id: loc }, itemId, qty);
}

export function pickUpStack(db: Db, userId: string, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to pick up items.' };
  return moveStack(db, { type: 'location', id: loc }, { type: 'player', id: userId }, itemId, qty);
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
  return moveInstanceBetween(db, instanceId, { type: 'location', id: loc }, { type: 'player', id: userId }, 'picked_up', now);
}
