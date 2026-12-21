/**
 * Acting where the character is (2026-12-21, the user: "operators that are
 * always in every single room sometimes accidentally do actions where their
 * character is not present - this should not be allowed with a simple error
 * message that's privately only seen by the operator making the mistake").
 * Operators see every place's channel; a player sees only their own. A command
 * that acts in the world, typed in a place's channel (or a thread under it) where
 * the character isn't, is refused privately before it runs. Channels that are no
 * place (off-topic, bot commands) are left as they were.
 */
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { getRoom } from '../db/repositories/rooms.js';
import type { Db } from '../types.js';

/** The active place a channel belongs to: its own channel, a room's thread there, or any thread under it; else null. */
export function placeOfChannel(db: Db, channelId: string, parentId?: string | null): string | null {
  for (const id of [channelId, getRoom(db, channelId)?.location_id, parentId]) {
    if (id && getLocation(db, id)?.state === 'active') return id;
  }
  return null;
}

/** Why an action typed in this channel isn't done (the private reply), or null. No character: left to the command. */
export function notHereReason(db: Db, userId: string, channelId: string, parentId?: string | null): string | null {
  const place = placeOfChannel(db, channelId, parentId);
  if (!place) return null;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || player.current_location_id === place) return null;
  const where = player.current_location_id ? `They're at <#${player.current_location_id}>.` : "They're travelling.";
  return `Your character isn't here, so nothing was done. ${where}`;
}
