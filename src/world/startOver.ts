import type { Db } from '../types.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getPlayer } from '../db/repositories/players.js';
import { getTransit } from '../db/repositories/transits.js';
import { aboardFlight } from './transit.js';
import { registerCharacter } from '../commands/register.js';
import { isWanted } from './law.js';
import { forgetFamiliarity } from './familiarity.js';
import { forgetPlayerLines } from '../db/repositories/sceneLines.js';

/**
 * Starting over from scratch (2026-12-16): a player with a character presses
 * Begin Orientation, confirms, and makes a new one. The old character is
 * deleted only when the new one is saved, in one transaction, so stopping
 * partway (or a refused name) changes nothing.
 */

/** Tables a fresh start clears for the player. */
export const WIPED_TABLES = [
  'players', // deleted and made again: name, species, profile, money, place, screen record
  'inventory_stacks', 'item_instances', // what the character carries (holder 'player'), and what's in their ships' holds
  'player_discoveries', 'mining_sessions', 'player_mood',
  'rooms', 'room_keys', // rooms the character owns (with everyone's keys to them), and keys it holds
  'room_presence', // the private room the character was in (2026-12-20): cleared by createPlayer, and for its own rooms
  'player_skills', 'skill_gains', // the old Perception skill (unused since 2026-12-17) and what it grew from
  'familiarity', 'familiarity_gains', 'scene_activity', // knowing and being known, both ways: a stranger to everyone
  'shuttle_bookings', // a seat booked ahead (the new character starts at spawn)
  'flight_passengers', // a seat on a shuttle still boarding (a reset is refused once it has left)
] as const;

/** Tables that name the player but stay: records about the person, not the character. */
export const KEPT_TABLES = [
  'ai_audit', 'character_posts', 'theft_log', 'accusations', // moderation and history
  'player_drip', // a rate limit
  'corpses', // world objects; their items belong to the corpse
  'wanted', // a reset is refused while wanted; an expired mark is history
  'transits', // a reset is refused while travelling
] as const;

/** Why this player can't start over now, or null. Checked when they press the button and again at the end. */
export function startOverProblem(db: Db, userId: string, now: number): string | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return 'you have no character to start over from';
  if (getTransit(db, userId)) return "you're travelling; start over once you arrive";
  // Only once it has left: a seat on a shuttle still boarding (perhaps booked ahead) just goes (review, 2026-12-17).
  if (aboardFlight(db, userId)) return "you're aboard a flight; start over once it lands";
  if (player.imprisoned === 1) return "you're held in a cell; start over once you're released";
  if (isWanted(db, userId, now)) return "you're wanted; start over once that's settled";
  // No wait between start-overs (the user's call, 2026-12-16).
  return null;
}

type Registered = ReturnType<typeof registerCharacter>;
export type StartOverResult = Registered & { oldLocationId?: string | null; oldRoomThreads?: string[]; guestRoomThreads?: string[] };

class Refused extends Error {
  constructor(readonly result: Registered) { super(result.message); }
}

/**
 * Delete the player's character and make the new one, all or nothing. Returns
 * what the caller must tidy on Discord: the old place's view, the old rooms'
 * threads, and other players' rooms it had keys to.
 */
export function startOver(db: Db, input: Parameters<typeof registerCharacter>[1], rng: () => number): StartOverResult {
  try {
    return db.transaction((): StartOverResult => {
      const problem = startOverProblem(db, input.userId, input.now);
      if (problem) throw new Refused({ ok: false, message: `You can't start over: ${problem}.` });
      const old = getPlayer(db, input.userId)!;
      const u = input.userId;
      const oldRoomThreads = (db.prepare('SELECT thread_id FROM rooms WHERE owner_id = ?').all(u) as { thread_id: string }[]).map((r) => r.thread_id);
      const guestRoomThreads = (db.prepare('SELECT k.thread_id FROM room_keys k JOIN rooms r ON r.thread_id = k.thread_id WHERE k.user_id = ? AND r.owner_id <> ?')
        .all(u, u) as { thread_id: string }[]).map((r) => r.thread_id);
      for (const t of oldRoomThreads) db.prepare('DELETE FROM room_keys WHERE thread_id = ?').run(t);
      // Nobody is in a room that's gone (2026-12-20); the new character is in none (createPlayer).
      for (const t of oldRoomThreads) db.prepare('DELETE FROM room_presence WHERE thread_id = ?').run(t);
      db.prepare('DELETE FROM rooms WHERE owner_id = ?').run(u);
      db.prepare('DELETE FROM room_keys WHERE user_id = ?').run(u);
      // Their ships' holds first, while the ships still say whose they are (2026-12-21).
      for (const s of listInstances(db, 'player', u)) {
        for (const table of ['inventory_stacks', 'item_instances']) db.prepare(`DELETE FROM ${table} WHERE holder_type = 'ship' AND holder_id = ?`).run(String(s.instance_id));
      }
      db.prepare("DELETE FROM inventory_stacks WHERE holder_type = 'player' AND holder_id = ?").run(u);
      db.prepare("DELETE FROM item_instances WHERE holder_type = 'player' AND holder_id = ?").run(u);
      db.prepare('DELETE FROM player_discoveries WHERE user_id = ?').run(u);
      db.prepare('DELETE FROM mining_sessions WHERE player_id = ?').run(u);
      db.prepare('DELETE FROM player_mood WHERE user_id = ?').run(u);
      db.prepare('DELETE FROM player_skills WHERE user_id = ?').run(u);
      db.prepare('DELETE FROM shuttle_bookings WHERE user_id = ?').run(u);
      db.prepare('DELETE FROM flight_passengers WHERE user_id = ?').run(u);
      db.prepare('DELETE FROM skill_gains WHERE user_id = ?').run(u);
      db.prepare("DELETE FROM skill_gains WHERE source = 'look' AND key = ?").run(u); // others' looks at the old character
      forgetFamiliarity(db, u);
      forgetPlayerLines(db, u); // their posts in the scene (story memory, 2026-12-27); the narration stays
      db.prepare('DELETE FROM players WHERE user_id = ?').run(u);
      const res = registerCharacter(db, input, rng);
      if (!res.ok) throw new Refused(res);
      // The narration language and the character-posts choice are the person's, not the character's.
      db.prepare('UPDATE players SET narration_language = ?, post_as_character = ? WHERE user_id = ?').run(old.narration_language, old.post_as_character, u);
      return { ...res, oldLocationId: old.current_location_id, oldRoomThreads, guestRoomThreads };
    })();
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
}
