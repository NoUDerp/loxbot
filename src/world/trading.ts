import { addBalance, getBalance, getPlayer } from '../db/repositories/players.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getInstance } from '../db/repositories/itemInstances.js';
import { plainName } from '../lib/plainName.js';
import { ifCarried } from './carry.js';
import { holderContents, moveInstanceBetween, moveStack } from './inventory.js';
import { insertTheftAttempt, lastStealAt } from '../db/repositories/theftLog.js';
import { getStealChance, getStealCooldownSeconds, getWantedFine } from '../db/repositories/config.js';
import { markWanted } from './law.js';
import { noteInteraction } from './familiarity.js';
import { sameArea } from './roomPresence.js';
import type { Db, Holder, StealOutcome, TradeItem } from '../types.js';

/**
 * Why a give, trade, steal or room key can't reach someone. The same words whether they're at another place,
 * in another area of this one, or have no character: a private room is never named (2026-12-20).
 */
export const NOT_TOGETHER = "They aren't here with you.";

/**
 * The shared active location of two distinct players, or null if they can't interact. Since 2026-12-20 they
 * must also be in the same area: both in the same private room, or both out in the main area.
 */
export function sharedLocation(db: Db, aId: string, bId: string): string | null {
  if (aId === bId) return null;
  const a = getPlayer(db, aId);
  const b = getPlayer(db, bId);
  if (!a || a.state !== 'active' || !a.current_location_id) return null;
  if (!b || b.state !== 'active' || b.current_location_id !== a.current_location_id) return null;
  return sameArea(db, aId, bId) ? a.current_location_id : null;
}

/** Move one TradeItem between two holders, stamping `event` on unique instances. */
export function moveOne(db: Db, from: Holder, to: Holder, ref: TradeItem, event: string, now: number): { ok: boolean; reason?: string } {
  if (ref.kind === 'stack') return moveStack(db, from, to, ref.itemId, ref.qty);
  return moveInstanceBetween(db, ref.instanceId, from, to, event, now);
}

/**
 * Why a gift or trade was refused for its weight (2026-12-21): who can't carry it and no numbers, for they'd give away
 * how much someone carries. The name is escaped: /trade posts it.
 */
const cantCarry = (db: Db) => (userId: string): { ok: boolean; reason?: string } => ({ ok: false, reason: `${plainName(getPlayer(db, userId)?.character_name ?? 'They')} can't carry that.` });

export function giveOne(db: Db, fromUserId: string, toUserId: string, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, fromUserId, toUserId)) return { ok: false, reason: NOT_TOGETHER };
  const res = ifCarried(db, [toUserId], () => moveOne(db, { type: 'player', id: fromUserId }, { type: 'player', id: toUserId }, ref, 'given', now), cantCarry(db));
  // Something done together: they come to know each other a little, if the other was around lately (2026-12-17).
  if (res.ok) noteInteraction(db, fromUserId, toUserId, now);
  return res;
}

/**
 * Why credits can't be given (2026-12-20), or null: a whole amount of at least 1, not to yourself, someone
 * here with you, and no more than the giver has (refused, never clamped). /give asks it before its question;
 * giveCredits asks it again when it runs.
 */
export function creditGiftProblem(db: Db, fromUserId: string, toUserId: string, amount: number): string | null {
  if (!Number.isSafeInteger(amount) || amount < 1) return 'Give a whole number of credits, at least 1.';
  if (fromUserId === toUserId) return "You can't give credits to yourself.";
  if (!sharedLocation(db, fromUserId, toUserId)) return NOT_TOGETHER;
  const have = getBalance(db, fromUserId);
  if (have < 1) return 'You have no credits.';
  if (have < amount) return `You only have ${have} credits.`;
  return null;
}

/** The 👍 question, for /give and /do alike: the exact amount, whom (their player's mention, in a private reply), and what they have. */
export function confirmCreditGift(name: string, userId: string, amount: number, have: number): string {
  return `Give ${amount} credits to ${name} (<@${userId}>)? You have ${have}. They are theirs to keep.`;
}

/**
 * Give credits to someone here with you (2026-12-20): /give's `credits` and /do's give_credits. Checked
 * again as it runs, and both balances change in one transaction. A gift isn't earnings: the drip window is
 * untouched.
 */
export function giveCredits(db: Db, fromUserId: string, toUserId: string, amount: number, now: number): { ok: boolean; reason?: string } {
  const res = db.transaction((): { ok: boolean; reason?: string } => {
    const problem = creditGiftProblem(db, fromUserId, toUserId, amount);
    if (problem) return { ok: false, reason: problem };
    addBalance(db, fromUserId, -amount);
    addBalance(db, toUserId, amount);
    return { ok: true };
  })();
  if (res.ok) noteInteraction(db, fromUserId, toUserId, now);
  return res;
}

function holderHas(db: Db, holder: Holder, ref: TradeItem): boolean {
  if (ref.kind === 'stack') return (getStack(db, holder.type, holder.id, ref.itemId)?.quantity ?? 0) >= ref.qty && ref.qty > 0;
  const inst = getInstance(db, ref.instanceId);
  return !!inst && inst.holder_type === holder.type && inst.holder_id === holder.id;
}

export function executeTrade(
  db: Db,
  proposerId: string,
  targetId: string,
  give: TradeItem[],
  want: TradeItem[],
  now: number,
): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, proposerId, targetId)) return { ok: false, reason: NOT_TOGETHER };
  const p: Holder = { type: 'player', id: proposerId };
  const t: Holder = { type: 'player', id: targetId };
  for (const g of give) if (!holderHas(db, p, g)) return { ok: false, reason: 'You no longer have what you offered.' };
  for (const w of want) if (!holderHas(db, t, w)) return { ok: false, reason: 'They no longer have what you asked for.' };
  const done = ifCarried(db, [proposerId, targetId], (): { ok: boolean; reason?: string } => {
    for (const g of give) moveOne(db, p, t, g, 'traded', now);
    for (const w of want) moveOne(db, t, p, w, 'traded', now);
    return { ok: true };
  }, cantCarry(db));
  if (!done.ok) return done;
  // Both agreed to it: they come to know each other a little (2026-12-17); after the trade is done.
  noteInteraction(db, proposerId, targetId, now, { agreed: true });
  return { ok: true };
}

export function stealItem(db: Db, thiefId: string, victimId: string, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, thiefId, victimId)) return { ok: false, reason: 'They slipped away before you could.' };
  return ifCarried(db, [thiefId], () => moveOne(db, { type: 'player', id: victimId }, { type: 'player', id: thiefId }, ref, 'stolen', now), () => ({ ok: false, reason: "it's too heavy to carry off." }));
}

export function attemptSteal(db: Db, thiefId: string, victimId: string, now: number, rng: () => number): StealOutcome {
  const loc = sharedLocation(db, thiefId, victimId);
  if (!loc) return { outcome: 'rejected', reason: NOT_TOGETHER };
  const last = lastStealAt(db, thiefId);
  if (last !== undefined && now - last < getStealCooldownSeconds(db) * 1000) {
    return { outcome: 'rejected', reason: 'You need to lay low a while longer.' };
  }
  const contents = holderContents(db, { type: 'player', id: victimId });
  if (contents.stacks.length === 0 && contents.instances.length === 0) return { outcome: 'empty' };
  const success = rng() < getStealChance(db);
  insertTheftAttempt(db, { thief_id: thiefId, victim_id: victimId, location_id: loc, caught: success ? 0 : 1, at: now });
  if (!success) {
    markWanted(db, { userId: thiefId, crime: 'theft', finable: 1, fine: getWantedFine(db), victimId }, now);
  }
  return { outcome: success ? 'success' : 'caught' };
}
