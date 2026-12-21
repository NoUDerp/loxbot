/**
 * How well one character knows another (2026-12-17, the user: "the more
 * interactions or time spent together results in better perception of the
 * other player, then look reveals more essentially when you get to know
 * somebody"). Per ordered pair, 0–100, from 0 (a stranger). It decides what
 * `/look` tells (src/world/look.ts) and whether a look is noticed. There is no
 * general Perception any more: the user chose per pair only.
 */
import { getPlayer } from '../db/repositories/players.js';
import { getRoom } from '../db/repositories/rooms.js';
import { currentRoom } from './roomPresence.js';
import type { Db } from '../types.js';

/** Time together: both active in one channel within this long. */
export const TOGETHER_MS = 15 * 60_000;
export const TOGETHER_GAIN = 3;
export const TOGETHER_DAILY = 9;
/** A give, a trade, or a /do whose posted line names them. */
export const INTERACT_GAIN = 2;
export const INTERACT_DAILY = 6;
/**
 * Talking (2026-12-21, the designer: "1 point per message posted. If someone doesn't talk, and only observes, it
 * wouldn't be that high for themselves"; the user: talking earns it): the poster, toward each character in their area.
 */
export const TALK_GAIN = 1;
export const TALK_DAILY = 10;
/** Exchanges (2026-12-21, the designer: "based on the amount you exchange items for sure higher value"): both ways. */
export const EXCHANGE_PER = 50;
export const EXCHANGE_MAX = 12;
export const EXCHANGE_DAILY = 20;
const GAINS_KEPT_MS = 2 * 86_400_000;
const ACTIVITY_KEPT_MS = 60 * 60_000;

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);
const utcHour = (now: number) => new Date(now).toISOString().slice(0, 13);

export function getFamiliarity(db: Db, userId: string, otherId: string): number {
  const row = db.prepare('SELECT points FROM familiarity WHERE user_id = ? AND other_id = ?').get(userId, otherId) as { points: number } | undefined;
  return row?.points ?? 0;
}

/** Add (or take away) points, kept within 0–100; the new value. */
export function addFamiliarity(db: Db, userId: string, otherId: string, points: number): number {
  const value = clamp(getFamiliarity(db, userId, otherId) + points);
  db.prepare(
    `INSERT INTO familiarity (user_id, other_id, points) VALUES (?, ?, ?)
     ON CONFLICT(user_id, other_id) DO UPDATE SET points = excluded.points`,
  ).run(userId, otherId, value);
  return value;
}

export type FamiliarityTier = 'Stranger' | 'Acquaintance' | 'Familiar' | 'Well known' | 'Known inside out';

/** The tier, at the points `/look` reads (look.ts SEES: 15, 35, 55, 75). */
export function familiarityTier(points: number): FamiliarityTier {
  if (points >= 75) return 'Known inside out';
  if (points >= 55) return 'Well known';
  if (points >= 35) return 'Familiar';
  if (points >= 15) return 'Acquaintance';
  return 'Stranger';
}

/** What a look adds at these points: less the higher it is (+4 from 0, +1 from 75, none at 100). */
export const lookGain = (points: number): number => Math.max(0, Math.ceil((100 - points) / 25));

/** What an exchange of this worth in credits adds: 1 per 50, at least 1, at most 12. */
export const exchangeGain = (worth: number): number => Math.min(EXCHANGE_MAX, Math.max(1, Math.floor(worth / EXCHANGE_PER)));

/**
 * One gain, one way, unless this source and key counted already or today's share for the pair is spent. With no key
 * (a message, an exchange), every one counts: its key is made from the time and the count so far, never a message's.
 */
function grant(db: Db, userId: string, otherId: string, source: string, key: string | null, points: number, daily: number, now: number): number {
  const day = utcDay(now);
  if (key !== null && db.prepare('SELECT 1 FROM familiarity_gains WHERE user_id = ? AND other_id = ? AND source = ? AND key = ?').get(userId, otherId, source, key)) return 0;
  const today = (db.prepare('SELECT coalesce(sum(points), 0) n FROM familiarity_gains WHERE user_id = ? AND other_id = ? AND source = ? AND day = ?')
    .get(userId, otherId, source, day) as { n: number }).n;
  const gain = Math.min(points, daily - today);
  if (gain <= 0) return 0;
  const made = (): string => {
    const n = (db.prepare('SELECT count(*) n FROM familiarity_gains WHERE user_id = ? AND other_id = ? AND source = ?').get(userId, otherId, source) as { n: number }).n;
    return `${now}.${n}`;
  };
  db.prepare('INSERT INTO familiarity_gains (user_id, other_id, source, key, day, at, points) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, otherId, source, key ?? made(), day, now, gain);
  addFamiliarity(db, userId, otherId, gain);
  return gain;
}

/**
 * Counting time together never stops what it counts (review, 2026-12-17): a
 * failure here (a locked or full database) is logged and the message, `/do`,
 * give or trade goes on.
 */
function quietly<T>(fallback: T, f: () => T): T {
  try {
    return f();
  } catch (err) {
    console.warn('Familiarity not counted:', err);
    return fallback;
  }
}

/** Both ways; what `a` gained. */
const grantPair = (db: Db, a: string, b: string, source: string, key: string | null, points: number, daily: number, now: number): number =>
  db.transaction(() => {
    const gained = grant(db, a, b, source, key, points, daily, now);
    grant(db, b, a, source, key, points, daily, now);
    return gained;
  })();

const activeAt = (db: Db, userId: string, locationId: string) => {
  const p = getPlayer(db, userId);
  return p?.state === 'active' && p.current_location_id === locationId;
};

/**
 * A character was active in a channel (a place's, or a room there): a message
 * there, or a `/do`. Everyone else active in the same channel in the last 15
 * minutes, and still in that place, comes to know them a little, both ways:
 * +3 once a UTC hour per pair, 9 a day.
 */
export function noteActivity(db: Db, userId: string, where: { channelId: string; locationId: string }, now: number): void {
  quietly(undefined, () => activity(db, userId, where, now));
}

function activity(db: Db, userId: string, where: { channelId: string; locationId: string }, now: number): void {
  if (!activeAt(db, userId, where.locationId)) return;
  db.prepare(
    `INSERT INTO scene_activity (channel_id, user_id, location_id, at) VALUES (?, ?, ?, ?)
     ON CONFLICT(channel_id, user_id) DO UPDATE SET location_id = excluded.location_id, at = excluded.at`,
  ).run(where.channelId, userId, where.locationId, now);
  const others = db.prepare('SELECT user_id FROM scene_activity WHERE channel_id = ? AND user_id <> ? AND at >= ?')
    .all(where.channelId, userId, now - TOGETHER_MS) as { user_id: string }[];
  // Only those still in this channel's area (review, 2026-12-20): someone who stepped into a private room since is
  // no longer together with the main area, nor the reverse. Outside rooms, everyone is in the main area: as before.
  const area = getRoom(db, where.channelId) ? where.channelId : null;
  for (const o of others) {
    if (activeAt(db, o.user_id, where.locationId) && (currentRoom(db, o.user_id)?.thread_id ?? null) === area) grantPair(db, userId, o.user_id, 'together', utcHour(now), TOGETHER_GAIN, TOGETHER_DAILY, now);
  }
}

/**
 * Something done with another character: +2 both ways, once a UTC hour per
 * pair, 6 a day. Unless they agreed to it (a trade), the other must have been
 * active in the same place in the last 15 minutes, so a give or a `/do`
 * naming someone idle can't be farmed alone. What `a` gained.
 */
export function noteInteraction(db: Db, a: string, b: string, now: number, opts: { agreed?: boolean } = {}): number {
  return quietly(0, () => interaction(db, a, b, now, opts));
}

function interaction(db: Db, a: string, b: string, now: number, opts: { agreed?: boolean }): number {
  if (a === b) return 0;
  const actor = getPlayer(db, a);
  // Someone who left meanwhile is forgotten; nothing brings them back (review).
  const place = actor?.state === 'active' ? actor.current_location_id : null;
  if (!place || !activeAt(db, b, place)) return 0;
  if (!opts.agreed) {
    const lately = db.prepare('SELECT 1 FROM scene_activity WHERE user_id = ? AND location_id = ? AND at >= ?').get(b, place, now - TOGETHER_MS);
    if (!lately) return 0;
  }
  return grantPair(db, a, b, 'interact', utcHour(now), INTERACT_GAIN, INTERACT_DAILY, now);
}

/** The area a channel is: a private room's thread, or the place's main area (null). */
const areaOf = (db: Db, channelId: string): string | null => (getRoom(db, channelId) ? channelId : null);

/**
 * A message posted in character there, or a `/do` whose line was posted (2026-12-21): the poster comes to know each
 * other active character in the same area a little, whether or not they have written: +1 each, 10 a day per pair. One
 * way: someone who only watches gains nothing from it. The poster must be in that area (a room's thread from outside
 * counts for nothing). What the poster gained, in all.
 */
export function noteTalk(db: Db, userId: string, where: { channelId: string; locationId: string }, now: number): number {
  return quietly(0, () => talk(db, userId, where, now));
}

function talk(db: Db, userId: string, where: { channelId: string; locationId: string }, now: number): number {
  if (!activeAt(db, userId, where.locationId)) return 0;
  const area = areaOf(db, where.channelId);
  if ((currentRoom(db, userId)?.thread_id ?? null) !== area) return 0;
  const others = db.prepare("SELECT user_id FROM players WHERE state = 'active' AND current_location_id = ? AND user_id <> ?")
    .all(where.locationId, userId) as { user_id: string }[];
  return db.transaction(() => others
    .filter((o) => (currentRoom(db, o.user_id)?.thread_id ?? null) === area)
    .reduce((sum, o) => sum + grant(db, userId, o.user_id, 'talk', null, TALK_GAIN, TALK_DAILY, now), 0))();
}

/**
 * Credits or things that changed hands between two characters here (2026-12-21): a gift, or a trade both agreed to.
 * Both come to know each other by its worth in credits (`exchangeGain`), 20 a day per pair; no need to have spoken
 * first. What `a` gained.
 */
export function noteExchange(db: Db, a: string, b: string, worth: number, now: number): number {
  return quietly(0, () => {
    if (a === b) return 0;
    const actor = getPlayer(db, a);
    // Someone who left meanwhile is forgotten; nothing brings them back (review).
    const place = actor?.state === 'active' ? actor.current_location_id : null;
    if (!place || !activeAt(db, b, place)) return 0;
    return grantPair(db, a, b, 'exchange', null, exchangeGain(worth), EXCHANGE_DAILY, now);
  });
}

/** A look: the looker comes to know the one looked at, the first look in a UTC day. What it added. */
export function gainFromLook(db: Db, lookerId: string, targetId: string, now: number): number {
  return db.transaction(() => grant(db, lookerId, targetId, 'look', utcDay(now), lookGain(getFamiliarity(db, lookerId, targetId)), 100, now))();
}

/** Whether a look is noticed: the one looked at knows the looker better than the looker knows them. */
export function noticesLook(db: Db, lookerId: string, targetId: string): boolean {
  return getFamiliarity(db, targetId, lookerId) > getFamiliarity(db, lookerId, targetId);
}

/** The active characters someone knows best (for their sheet). */
export function knownBest(db: Db, userId: string, n = 3): { name: string; points: number; tier: FamiliarityTier }[] {
  const rows = db.prepare(
    `SELECT p.character_name name, f.points points FROM familiarity f JOIN players p ON p.user_id = f.other_id
     WHERE f.user_id = ? AND f.points > 0 AND p.state = 'active' ORDER BY f.points DESC, p.character_name LIMIT ?`,
  ).all(userId, n) as { name: string; points: number }[];
  return rows.map((r) => ({ ...r, tier: familiarityTier(r.points) }));
}

/** A character gone (started over, left): nobody knows it, and it knows nobody. */
export function forgetFamiliarity(db: Db, userId: string): void {
  db.transaction(() => {
    db.prepare('DELETE FROM familiarity WHERE user_id = ? OR other_id = ?').run(userId, userId);
    db.prepare('DELETE FROM familiarity_gains WHERE user_id = ? OR other_id = ?').run(userId, userId);
    db.prepare('DELETE FROM scene_activity WHERE user_id = ?').run(userId);
  })();
}

/** Forget who was active where after an hour, and what counted after two days; old Perception look rows too. Hourly. */
export function pruneFamiliarityRecords(db: Db, now: number): void {
  db.prepare('DELETE FROM scene_activity WHERE at < ?').run(now - ACTIVITY_KEPT_MS);
  db.prepare('DELETE FROM familiarity_gains WHERE at < ?').run(now - GAINS_KEPT_MS);
  db.prepare("DELETE FROM skill_gains WHERE source = 'look' AND at < ?").run(now - GAINS_KEPT_MS);
}
