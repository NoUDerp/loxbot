import { getPlayer } from '../db/repositories/players.js';
import { moveInstanceBetween, moveStack } from './inventory.js';
import type { Db, Holder, TradeItem } from '../types.js';

/** The shared active location of two distinct players, or null if they can't interact. */
export function sharedLocation(db: Db, aId: string, bId: string): string | null {
  if (aId === bId) return null;
  const a = getPlayer(db, aId);
  const b = getPlayer(db, bId);
  if (!a || a.state !== 'active' || !a.current_location_id) return null;
  if (!b || b.state !== 'active' || b.current_location_id !== a.current_location_id) return null;
  return a.current_location_id;
}

/** Move one TradeItem between two holders, stamping `event` on unique instances. */
export function moveOne(db: Db, from: Holder, to: Holder, ref: TradeItem, event: string, now: number): { ok: boolean; reason?: string } {
  if (ref.kind === 'stack') return moveStack(db, from, to, ref.itemId, ref.qty);
  return moveInstanceBetween(db, ref.instanceId, from, to, event, now);
}

export function giveOne(db: Db, fromUserId: string, toUserId: string, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, fromUserId, toUserId)) return { ok: false, reason: 'You must both be at the same location.' };
  return moveOne(db, { type: 'player', id: fromUserId }, { type: 'player', id: toUserId }, ref, 'given', now);
}
