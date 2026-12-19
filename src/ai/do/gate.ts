/**
 * Who may `/do` right now, checked in order before any model call: narration on
 * for the server, AI clients and classifiers ready, the server not
 * safety-paused, an active placed character who isn't AI-blocked, a 15 s
 * per-player cooldown, one `/do` in flight per player. Then one unit of the
 * same counters narration uses: the server's daily cap, the player's daily
 * share, the player's hourly quota. Synchronous, so nothing can slip between
 * the checks and the spending.
 */
import { getPlayer } from '../../db/repositories/players.js';
import type { Db } from '../../types.js';
import type { AiClients } from '../llmClient.js';
import { consumeNarrationBudget, getNarrationPlayerHourly, isAiBlocked, isNarrationEnabled } from '../narration.js';
import { hourlyQuota } from '../narrator.js';
import { classifiersReady } from '../safety/classifier.js';
import { isAiPaused } from '../safety/strikes.js';
import { TEMPLATES } from './prompts.js';

export const DO_COOLDOWN_MS = 15_000;

export const GATE_REPLIES = {
  off: "Free-form actions are switched off in this world. Use the game's commands.",
  paused: 'Free-form actions are paused in this world for now. Use the game\'s commands.',
  unregistered: 'Register a character first (`/register`).',
  travelling: "You're on the move — try again when you arrive.",
  blocked: "You can't use free-form actions in this world.",
  limit: "The world has heard enough for now — you've reached the limit on free-form actions. Use the game's commands.",
};

/**
 * A refusal; `retryAt` (the gate's clock, ms) when trying again later can work, so /do
 * offers a Try again button: the per-player wait (when it ends) and "busy" (any time).
 */
export type Gate = { ok: true; release: () => void } | { ok: false; reply: string; retryAt?: number };

const inFlight = new WeakMap<Db, Set<string>>();
const lastUse = new WeakMap<Db, Map<string, number>>();
const of = <T>(map: WeakMap<Db, T>, db: Db, make: () => T): T => {
  let v = map.get(db);
  if (!v) map.set(db, (v = make()));
  return v;
};

/**
 * What an empty `/do`'s guide checks (2026-12-19): it uses no AI, so not the AI's
 * state, the pause, the wait or the hourly share; who can't use `/do` hears why.
 */
export function guideGate(db: Db, userId: string): string | null {
  if (!isNarrationEnabled(db)) return GATE_REPLIES.off;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return GATE_REPLIES.unregistered;
  if (isAiBlocked(db, userId)) return GATE_REPLIES.blocked;
  return null;
}

export function openDoGate(db: Db, userId: string, ai: AiClients | null, now: number): Gate {
  const no = (reply: string): Gate => ({ ok: false, reply });
  if (!isNarrationEnabled(db)) return no(GATE_REPLIES.off);
  // No AI on this bot (no key, budget spent, paused): not a GM's choice, so not "switched off".
  if (!ai || !ai.narrator.withTools || (ai.narrator.ready && !ai.narrator.ready()) || !classifiersReady(ai.safety)) return no(TEMPLATES.unavailable);
  if (isAiPaused(db, now)) return no(GATE_REPLIES.paused);
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return no(GATE_REPLIES.unregistered);
  if (!player.current_location_id) return no(GATE_REPLIES.travelling);
  if (isAiBlocked(db, userId)) return no(GATE_REPLIES.blocked);
  const last = of(lastUse, db, () => new Map()).get(userId);
  if (last !== undefined && now - last < DO_COOLDOWN_MS) {
    return { ok: false, reply: TEMPLATES.cooldown(Math.ceil((DO_COOLDOWN_MS - (now - last)) / 1000)), retryAt: last + DO_COOLDOWN_MS };
  }
  const busy = of(inFlight, db, () => new Set());
  // Busy can be tried again at any time (review, 2026-12-17: a retry landing here lost the player's words).
  if (busy.has(userId)) return { ok: false, reply: TEMPLATES.busy, retryAt: now };
  const hourly = getNarrationPlayerHourly(db);
  if (!hourlyQuota(db).canTake(userId, hourly, now)) return no(GATE_REPLIES.limit);
  if (!consumeNarrationBudget(db, now, userId)) return no(GATE_REPLIES.limit);
  hourlyQuota(db).tryTake(userId, hourly, now);
  busy.add(userId);
  of(lastUse, db, () => new Map()).set(userId, now);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      busy.delete(userId);
    },
  };
}

/** Run `fn` inside the gate; the in-flight lock is released however it ends. */
export async function withDoGate<T>(gate: Gate & { ok: true }, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    gate.release();
  }
}
