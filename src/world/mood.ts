import { getMoodRow, upsertMood } from '../db/repositories/mood.js';
import type { Db, Mood } from '../types.js';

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
