import type { Db, RoomRow } from '../../types.js';

export function createRoom(db: Db, r: { threadId: string; locationId: string; ownerId: string; name: string }): void {
  db.prepare('INSERT INTO rooms (thread_id, location_id, owner_id, name) VALUES (?, ?, ?, ?)')
    .run(r.threadId, r.locationId, r.ownerId, r.name);
}

export function getRoom(db: Db, threadId: string): RoomRow | undefined {
  return db.prepare('SELECT * FROM rooms WHERE thread_id = ?').get(threadId) as RoomRow | undefined;
}

export function listRoomsAt(db: Db, locationId: string): RoomRow[] {
  return db.prepare('SELECT * FROM rooms WHERE location_id = ?').all(locationId) as RoomRow[];
}

export function listRoomsOwnedAt(db: Db, ownerId: string, locationId: string): RoomRow[] {
  return db.prepare('SELECT * FROM rooms WHERE owner_id = ? AND location_id = ?').all(ownerId, locationId) as RoomRow[];
}

export function deleteRoom(db: Db, threadId: string): void {
  db.transaction(() => {
    db.prepare('DELETE FROM room_keys WHERE thread_id = ?').run(threadId);
    db.prepare('DELETE FROM room_presence WHERE thread_id = ?').run(threadId);
    db.prepare('DELETE FROM rooms WHERE thread_id = ?').run(threadId);
  })();
}

export function setRoomLocked(db: Db, threadId: string, locked: boolean): void {
  db.prepare('UPDATE rooms SET locked = ? WHERE thread_id = ?').run(locked ? 1 : 0, threadId);
}

export function setRoomsLockedForOwnerAt(db: Db, ownerId: string, locationId: string, locked: boolean): void {
  db.prepare('UPDATE rooms SET locked = ? WHERE owner_id = ? AND location_id = ?').run(locked ? 1 : 0, ownerId, locationId);
  // Locked, its guests are out for good (review, 2026-12-20): not back in, unasked, when it unlocks.
  if (locked) {
    db.prepare('DELETE FROM room_presence WHERE user_id <> ? AND thread_id IN (SELECT thread_id FROM rooms WHERE owner_id = ? AND location_id = ?)')
      .run(ownerId, ownerId, locationId);
  }
}

export function addRoomKey(db: Db, threadId: string, userId: string): void {
  db.prepare('INSERT INTO room_keys (thread_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(threadId, userId);
}

export function removeRoomKey(db: Db, threadId: string, userId: string): void {
  db.prepare('DELETE FROM room_keys WHERE thread_id = ? AND user_id = ?').run(threadId, userId);
  // Out of it too (review, 2026-12-20): a key given back later doesn't put them back in.
  db.prepare('DELETE FROM room_presence WHERE thread_id = ? AND user_id = ?').run(threadId, userId);
}

export function hasRoomKey(db: Db, threadId: string, userId: string): boolean {
  return !!db.prepare('SELECT 1 FROM room_keys WHERE thread_id = ? AND user_id = ?').get(threadId, userId);
}

export function listRoomKeys(db: Db, threadId: string): string[] {
  return (db.prepare('SELECT user_id FROM room_keys WHERE thread_id = ?').all(threadId) as { user_id: string }[]).map((r) => r.user_id);
}
