import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  createRoom, getRoom, listRoomsAt, listRoomsOwnedAt, deleteRoom,
  setRoomsLockedForOwnerAt, addRoomKey, removeRoomKey, hasRoomKey, listRoomKeys,
} from './rooms.js';

describe('rooms schema', () => {
  it('creates rooms + room_keys with locked defaulting to 0', () => {
    const db = new Database(':memory:');
    applySchema(db);
    db.prepare("INSERT INTO rooms (thread_id, location_id, owner_id, name) VALUES ('t1','L','u1','Back Booth')").run();
    const r = db.prepare("SELECT * FROM rooms WHERE thread_id='t1'").get() as { locked: number; name: string };
    expect(r.locked).toBe(0);
    expect(r.name).toBe('Back Booth');
    db.prepare("INSERT INTO room_keys (thread_id, user_id) VALUES ('t1','u2')").run();
    expect(db.prepare("SELECT COUNT(*) c FROM room_keys WHERE thread_id='t1'").get()).toMatchObject({ c: 1 });
  });
});

describe('rooms repo', () => {
  it('creates/reads/lists/locks/deletes rooms and manages keys', () => {
    const db = new Database(':memory:');
    applySchema(db);
    createRoom(db, { threadId: 't1', locationId: 'L', ownerId: 'u1', name: 'Booth' });
    createRoom(db, { threadId: 't2', locationId: 'L', ownerId: 'u2', name: 'Nook' });
    expect(getRoom(db, 't1')).toMatchObject({ owner_id: 'u1', locked: 0 });
    expect(listRoomsAt(db, 'L').map((r) => r.thread_id).sort()).toEqual(['t1', 't2']);
    expect(listRoomsOwnedAt(db, 'u1', 'L').map((r) => r.thread_id)).toEqual(['t1']);

    setRoomsLockedForOwnerAt(db, 'u1', 'L', true);
    expect(getRoom(db, 't1')?.locked).toBe(1);
    expect(getRoom(db, 't2')?.locked).toBe(0); // only u1's rooms locked

    addRoomKey(db, 't1', 'guest');
    expect(hasRoomKey(db, 't1', 'guest')).toBe(true);
    expect(listRoomKeys(db, 't1')).toEqual(['guest']);
    removeRoomKey(db, 't1', 'guest');
    expect(hasRoomKey(db, 't1', 'guest')).toBe(false);

    addRoomKey(db, 't1', 'g2');
    deleteRoom(db, 't1');
    expect(getRoom(db, 't1')).toBeUndefined();
    expect(listRoomKeys(db, 't1')).toEqual([]); // keys cascade-deleted
  });
});
