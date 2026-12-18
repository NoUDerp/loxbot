import { hasRoomKey, listRoomsAt, setRoomsLockedForOwnerAt } from '../db/repositories/rooms.js';
import type { Db, RoomRow } from '../types.js';

/** The longest room name: Discord's limit for a thread name. */
export const ROOM_NAME_MAX = 100;

export function lockOwnerRooms(db: Db, ownerId: string, locationId: string): void {
  setRoomsLockedForOwnerAt(db, ownerId, locationId, true);
}

export function unlockOwnerRooms(db: Db, ownerId: string, locationId: string): void {
  setRoomsLockedForOwnerAt(db, ownerId, locationId, false);
}

export function canEnterRoom(
  db: Db, userId: string, room: RoomRow, userLocationId: string | null,
): { ok: boolean; reason?: string } {
  if (userLocationId !== room.location_id) return { ok: false, reason: "You must be at the room's location to enter." };
  const isOwner = room.owner_id === userId;
  if (!isOwner && !hasRoomKey(db, room.thread_id, userId)) return { ok: false, reason: "You don't have a key to that room." };
  if (room.locked && !isOwner) return { ok: false, reason: 'The room is locked while its owner is away.' };
  return { ok: true };
}

/** thread_ids of rooms at `locationId` where `userId` is a guest (has a key, not the owner). */
export function guestRoomsToEvict(db: Db, userId: string, locationId: string): string[] {
  return listRoomsAt(db, locationId)
    .filter((r) => r.owner_id !== userId && hasRoomKey(db, r.thread_id, userId))
    .map((r) => r.thread_id);
}
