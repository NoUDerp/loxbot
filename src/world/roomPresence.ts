/**
 * A private room as a sub-location (2026-12-20). The user: "when in a private
 * room, it should be treated as a sub-location, meaning the same people are
 * not visible here, etc; but it is still the same kind of setting". A
 * character is in a room from when they enter it, or post or use a command in
 * its thread, until they do so in the place's channel or move away ("where
 * you last acted"). The record is checked on every read: a room gone, a key
 * lost or a room locked puts them back in the main area with no other code.
 */
import { getPlayer } from '../db/repositories/players.js';
import { getRoom } from '../db/repositories/rooms.js';
import type { Db, RoomRow } from '../types.js';
import { canEnterRoom } from './rooms.js';

export function enterRoomPresence(db: Db, userId: string, threadId: string, now: number): void {
  db.prepare('INSERT INTO room_presence (user_id, thread_id, since) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET thread_id = excluded.thread_id, since = excluded.since')
    .run(userId, threadId, now);
}

export function leaveRoomPresence(db: Db, userId: string): void {
  db.prepare('DELETE FROM room_presence WHERE user_id = ?').run(userId);
}

/** The room the character is in, if they still may be: the room exists, it's at their place, and they're allowed in. */
export function currentRoom(db: Db, userId: string): RoomRow | null {
  const row = db.prepare('SELECT thread_id FROM room_presence WHERE user_id = ?').get(userId) as { thread_id: string } | undefined;
  if (!row) return null;
  const room = getRoom(db, row.thread_id);
  const player = getPlayer(db, userId);
  if (room && player?.state === 'active' && canEnterRoom(db, userId, room, player.current_location_id).ok) return room;
  // No longer counts: dropped, so nothing later brings it back (review, 2026-12-20).
  leaveRoomPresence(db, userId);
  return null;
}

/**
 * Typed in a private room's thread the character isn't in: why not (the room's
 * own reason: locked, no key, another place), else null. Not a room's thread,
 * or the room they're in: null.
 */
export function notInRoomReason(db: Db, userId: string, channelId: string): string | null {
  const room = getRoom(db, channelId);
  const player = getPlayer(db, userId);
  // No character: the command's own answer (register first) is the useful one (review, 2026-12-20).
  if (!room || player?.state !== 'active' || currentRoom(db, userId)?.thread_id === room.thread_id) return null;
  return canEnterRoom(db, userId, room, player.current_location_id).reason ?? "You aren't in that room.";
}

/** Where the character's lines go: their room's thread, else their place's channel (a location's id is its channel's). */
export function areaChannel(db: Db, userId: string): string | null {
  return currentRoom(db, userId)?.thread_id ?? getPlayer(db, userId)?.current_location_id ?? null;
}

/** Both at the same place, and both in the same room or both in its main area. */
export function sameArea(db: Db, a: string, b: string): boolean {
  const pa = getPlayer(db, a);
  const pb = getPlayer(db, b);
  if (!pa?.current_location_id || pa.current_location_id !== pb?.current_location_id) return false;
  return (currentRoom(db, a)?.thread_id ?? null) === (currentRoom(db, b)?.thread_id ?? null);
}

/**
 * Where the character just acted (a command, or an in-character message): a
 * room's thread at their place that they may enter puts them in it; their
 * place's channel puts them back in the main area; anywhere else changes nothing.
 */
/**
 * Whether a character is still where a line posts (2026-12-21): in that room, for a room's thread; else
 * at that place. A gift's recipient is pinged only then: a mention in a private thread can add them to it.
 */
export function stillIn(db: Db, userId: string, channelId: string): boolean {
  if (getRoom(db, channelId)) return currentRoom(db, userId)?.thread_id === channelId;
  return getPlayer(db, userId)?.current_location_id === channelId;
}

export function noteWhereActed(db: Db, userId: string, channelId: string, now: number): void {
  const after = roomAfterActing(db, userId, channelId);
  if (after === undefined) return;
  if (after === null) leaveRoomPresence(db, userId);
  else if (after !== currentRoom(db, userId)?.thread_id) enterRoomPresence(db, userId, after, now);
}

/**
 * The room the character would be in once they act in `channelId` (its thread id), null for the main area;
 * undefined when acting there changes nothing (no character, or a channel that is neither). Changes nothing:
 * the `/look` picker asks it while a command is still being typed.
 */
export function roomAfterActing(db: Db, userId: string, channelId: string): string | null | undefined {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return undefined;
  if (channelId === player.current_location_id) return null;
  const room = getRoom(db, channelId);
  return room && canEnterRoom(db, userId, room, player.current_location_id).ok ? room.thread_id : undefined;
}
