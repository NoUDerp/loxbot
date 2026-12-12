import { getConfig, setConfig } from '../../db/repositories/config.js';
import type { Db } from '../../types.js';
import { setAiBlocked } from '../narration.js';
import { HOUR_MS } from '../throttle.js';

/**
 * The Safety's abuse response, persisted per server so a restart doesn't
 * forget it.
 *
 * - A **strike** is a player's own doing: text they typed was flagged, or a
 *   call carrying it was blocked by a provider's moderation. Three in an hour
 *   blocks that player from the AI (the same block a GM sets with `/gm player
 *   ai-block`, and lifts the same way).
 * - A **flag** is any content flag on the server, including the model's own
 *   output. Ten in an hour pauses AI on that server for an hour: something is
 *   being probed, or a model is misbehaving.
 */

export const STRIKES_TO_BLOCK = 3;
export const FLAGS_TO_PAUSE = 10;
export const PAUSE_MS = HOUR_MS;

interface State {
  strikes: Record<string, number[]>;
  flags: number[];
  pausedUntil: number;
}

const KEY = 'safety_state';

function read(db: Db): State {
  try {
    const s = JSON.parse(getConfig(db, KEY) ?? '{}') as Partial<State>;
    return {
      strikes: s.strikes && typeof s.strikes === 'object' ? s.strikes : {},
      flags: Array.isArray(s.flags) ? s.flags.filter((n) => typeof n === 'number') : [],
      pausedUntil: typeof s.pausedUntil === 'number' ? s.pausedUntil : 0,
    };
  } catch {
    return { strikes: {}, flags: [], pausedUntil: 0 };
  }
}

function write(db: Db, s: State): void {
  setConfig(db, KEY, JSON.stringify(s));
}

const recent = (times: number[], now: number) => times.filter((t) => t > now - HOUR_MS);

/** Drop strike and flag times older than an hour (the pause itself is kept). */
export function pruneSafetyState(db: Db, now: number): void {
  const s = read(db);
  const strikes: Record<string, number[]> = {};
  for (const [id, times] of Object.entries(s.strikes)) {
    const kept = recent(times, now);
    if (kept.length) strikes[id] = kept;
  }
  const flags = recent(s.flags, now);
  const changed = flags.length !== s.flags.length || Object.keys(strikes).length !== Object.keys(s.strikes).length
    || Object.entries(strikes).some(([id, t]) => t.length !== s.strikes[id]?.length);
  if (changed) write(db, { ...s, strikes, flags });
}

/** Whether AI is paused on this server after too many flags. */
export const isAiPaused = (db: Db, now: number): boolean => read(db).pausedUntil > now;

export function pausedUntil(db: Db): number {
  return read(db).pausedUntil;
}

/** Lift a server pause early (GM). */
export function clearPause(db: Db): void {
  write(db, { ...read(db), pausedUntil: 0, flags: [] });
}

/** Strikes a player has in the last hour. */
export function strikeCount(db: Db, userId: string, now: number): number {
  return recent(read(db).strikes[userId] ?? [], now).length;
}

/** Content flags on this server in the last hour (toward the pause). */
export function flagCount(db: Db, now: number): number {
  return recent(read(db).flags, now).length;
}

export interface FlagOutcome {
  /** This flag paused the server (only reported once per pause). */
  paused: boolean;
}

/** Count a content flag for the server. */
export function recordFlag(db: Db, now: number): FlagOutcome {
  const s = read(db);
  const flags = [...recent(s.flags, now), now];
  const wasPaused = s.pausedUntil > now;
  const pause = !wasPaused && flags.length >= FLAGS_TO_PAUSE;
  write(db, { ...s, flags: pause ? [] : flags, pausedUntil: pause ? now + PAUSE_MS : s.pausedUntil });
  return { paused: pause };
}

export interface StrikeOutcome extends FlagOutcome {
  strikes: number;
  /** This strike blocked the player. */
  blocked: boolean;
}

/** Count a strike against a player (also a flag for the server). */
export function recordStrike(db: Db, userId: string, now: number): StrikeOutcome {
  const s = read(db);
  const mine = [...recent(s.strikes[userId] ?? [], now), now];
  const blocked = mine.length === STRIKES_TO_BLOCK;
  // Drop players whose strikes have all expired, so the record doesn't grow.
  const strikes: Record<string, number[]> = {};
  for (const [id, times] of Object.entries(s.strikes)) {
    const kept = recent(times, now);
    if (kept.length && id !== userId) strikes[id] = kept;
  }
  strikes[userId] = mine;
  write(db, { ...s, strikes });
  if (blocked) setAiBlocked(db, userId, true);
  return { strikes: mine.length, blocked, ...recordFlag(db, now) };
}
