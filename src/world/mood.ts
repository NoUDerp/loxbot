import { getMoodRow, upsertMood, getConsumableEffect, getLastPlayAt, setLastPlayAt } from '../db/repositories/mood.js';
import type { Db, Mood } from '../types.js';
import { holderContents, takeItem } from './inventory.js';
import { getPlayCooldownSeconds } from '../db/repositories/config.js';

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function getMood(db: Db, userId: string): Mood {
  const r = getMoodRow(db, userId);
  return { happiness: r.happiness, energy: r.energy, comfort: r.comfort, sociability: r.sociability };
}

export function adjustMood(db: Db, userId: string, deltas: Partial<Mood>): Mood {
  const cur = getMood(db, userId);
  const next: Mood = {
    happiness: clamp(cur.happiness + (deltas.happiness ?? 0), 0, 100),
    energy: clamp(cur.energy + (deltas.energy ?? 0), 0, 100),
    comfort: clamp(cur.comfort + (deltas.comfort ?? 0), 0, 100),
    sociability: clamp(cur.sociability + (deltas.sociability ?? 0), 0, 100),
  };
  upsertMood(db, userId, next);
  return next;
}

/** MUD multiplier in [0.85, 1.15] from Happiness + Energy (Comfort/Sociability are flavor only for now). */
export function moodFactorFor(db: Db, userId: string): number {
  const { happiness, energy } = getMood(db, userId);
  return clamp(1 + ((happiness + energy) / 2 - 50) * 0.003, 0.85, 1.15);
}

export function consumeForMood(
  db: Db,
  userId: string,
  itemId: string,
): { ok: boolean; reason?: string; applied?: Partial<Mood> } {
  const effect = getConsumableEffect(db, itemId);
  if (!effect) return { ok: false, reason: "You can't consume that." };
  const holds = holderContents(db, { type: 'player', id: userId }).stacks.some((s) => s.itemId === itemId);
  if (!holds) return { ok: false, reason: "You don't have that." };
  const taken = takeItem(db, { type: 'player', id: userId }, itemId, 1);
  if (!taken.ok) return { ok: false, reason: taken.reason ?? "You don't have that." };
  const applied: Partial<Mood> = {
    happiness: effect.d_happiness, energy: effect.d_energy,
    comfort: effect.d_comfort, sociability: effect.d_sociability,
  };
  adjustMood(db, userId, applied);
  return { ok: true, applied };
}

export const PLAY_ACTIVITIES: Record<'rest' | 'socialize' | 'game', Partial<Mood>> = {
  rest: { energy: 15, comfort: 10, sociability: -5 },
  socialize: { sociability: 15, happiness: 10, energy: -5 },
  game: { happiness: 15, energy: 5 },
};

export function playAction(
  db: Db,
  userId: string,
  activity: 'rest' | 'socialize' | 'game',
  now: number,
): { ok: boolean; reason?: string; applied?: Partial<Mood>; retryAfter?: number } {
  const cooldownMs = getPlayCooldownSeconds(db) * 1000;
  const last = getLastPlayAt(db, userId);
  const elapsed = now - last;
  if (last > 0 && elapsed < cooldownMs) {
    return { ok: false, reason: 'You need a moment before playing again.', retryAfter: Math.ceil((cooldownMs - elapsed) / 1000) };
  }
  const applied = PLAY_ACTIVITIES[activity];
  adjustMood(db, userId, applied);
  setLastPlayAt(db, userId, Math.max(1, now));
  return { ok: true, applied };
}
