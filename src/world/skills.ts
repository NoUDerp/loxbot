/**
 * Skills that grow with play (2026-12-17). The first is Perception: how much
 * `/look` tells you about another character, and whether they notice you
 * looking (src/world/look.ts). Points run 0–100.
 */
import { getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';

export type Skill = 'perception';
export const PERCEPTION_START = 10;
/** Looks that can raise Perception in one UTC day (each at a different character). */
export const LOOK_GAINS_PER_DAY = 5;
const LOOK_RECORD_MS = 2 * 86_400_000;

const START: Record<Skill, number> = { perception: PERCEPTION_START };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function getSkill(db: Db, userId: string, skill: Skill): number {
  const row = db.prepare('SELECT points FROM player_skills WHERE user_id = ? AND skill = ?').get(userId, skill) as { points: number } | undefined;
  return row?.points ?? START[skill];
}

/** Add (or take away) points, kept within 0–100; the new value. */
export function addSkill(db: Db, userId: string, skill: Skill, points: number): number {
  const value = clamp(getSkill(db, userId, skill) + points);
  db.prepare(
    `INSERT INTO player_skills (user_id, skill, points) VALUES (?, ?, ?)
     ON CONFLICT(user_id, skill) DO UPDATE SET points = excluded.points`,
  ).run(userId, skill, value);
  return value;
}

/** Perception's tier, by points: what `/look` tells at each is in look.ts. */
export function perceptionTier(points: number): 'Unobservant' | 'Observant' | 'Keen' | 'Sharp' | 'Uncanny' {
  if (points >= 75) return 'Uncanny';
  if (points >= 55) return 'Sharp';
  if (points >= 35) return 'Keen';
  if (points >= 15) return 'Observant';
  return 'Unobservant';
}

/** What a look gains at these points: less the higher it is (+4 at 10, +1 from 75, none at 100). */
export const lookGain = (points: number): number => Math.max(0, Math.ceil((100 - points) / 25));

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * Perception from looking at a character: the first look at them in a UTC
 * day, up to LOOK_GAINS_PER_DAY characters a day. Returns the points gained.
 */
export function gainFromLooking(db: Db, userId: string, targetId: string, now: number): number {
  return db.transaction(() => {
    pruneLookRecords(db, now);
    const day = utcDay(now);
    const seen = db.prepare("SELECT 1 FROM skill_gains WHERE user_id = ? AND skill = 'perception' AND source = 'look' AND key = ? AND day = ?").get(userId, targetId, day);
    if (seen) return 0;
    const today = (db.prepare("SELECT count(*) n FROM skill_gains WHERE user_id = ? AND skill = 'perception' AND source = 'look' AND day = ?").get(userId, day) as { n: number }).n;
    if (today >= LOOK_GAINS_PER_DAY) return 0;
    const gain = lookGain(getSkill(db, userId, 'perception'));
    db.prepare("INSERT INTO skill_gains (user_id, skill, source, key, day, at, points) VALUES (?, 'perception', 'look', ?, ?, ?, ?)").run(userId, targetId, day, now, gain);
    if (gain > 0) addSkill(db, userId, 'perception', gain);
    return gain;
  })();
}

/** Forget whom anyone looked at, after two days (also run hourly by the guild's schedules). */
export function pruneLookRecords(db: Db, now: number): void {
  db.prepare("DELETE FROM skill_gains WHERE source = 'look' AND at < ?").run(now - LOOK_RECORD_MS);
}

/** Perception from exploring: +1 the first time a character stands in a place. Returns the points gained. */
export function gainFromExploring(db: Db, userId: string, locationId: string, now: number): number {
  if (getPlayer(db, userId)?.state !== 'active') return 0;
  return db.transaction(() => {
    const added = db.prepare(
      "INSERT INTO skill_gains (user_id, skill, source, key, day, at, points) VALUES (?, 'perception', 'explore', ?, '', ?, 1) ON CONFLICT DO NOTHING",
    ).run(userId, locationId, now).changes;
    if (!added) return 0;
    addSkill(db, userId, 'perception', 1);
    return 1;
  })();
}
