import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack, listStacks, setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance, deleteInstance, listInstances } from '../db/repositories/itemInstances.js';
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
