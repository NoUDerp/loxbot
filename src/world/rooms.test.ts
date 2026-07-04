import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createRoom, getRoom, addRoomKey } from '../db/repositories/rooms.js';
import { lockOwnerRooms, unlockOwnerRooms, canEnterRoom } from './rooms.js';

function db0() { const db = new Database(':memory:'); applySchema(db); return db; }

describe('lock/unlock owner rooms', () => {
  it('locks and unlocks only the owner\'s rooms at a location', () => {
    const db = db0();
    createRoom(db, { threadId: 't1', locationId: 'L', ownerId: 'u1', name: 'A' });
    lockOwnerRooms(db, 'u1', 'L');
    expect(getRoom(db, 't1')?.locked).toBe(1);
    unlockOwnerRooms(db, 'u1', 'L');
    expect(getRoom(db, 't1')?.locked).toBe(0);
  });
});

describe('canEnterRoom', () => {
  it('gates on co-location, key/owner, and lock', () => {
    const db = db0();
    createRoom(db, { threadId: 't1', locationId: 'L', ownerId: 'owner', name: 'A' });
    const room = () => getRoom(db, 't1')!;
    // not co-located
    expect(canEnterRoom(db, 'owner', room(), 'OTHER').ok).toBe(false);
    // owner co-located → ok
    expect(canEnterRoom(db, 'owner', room(), 'L').ok).toBe(true);
    // stranger without a key → rejected
    expect(canEnterRoom(db, 'guest', room(), 'L').ok).toBe(false);
    // key-holder → ok while unlocked
    addRoomKey(db, 't1', 'guest');
    expect(canEnterRoom(db, 'guest', room(), 'L').ok).toBe(true);
    // locked → key-holder refused, owner still ok
    lockOwnerRooms(db, 'owner', 'L');
    expect(canEnterRoom(db, 'guest', room(), 'L').ok).toBe(false);
    expect(canEnterRoom(db, 'owner', room(), 'L').ok).toBe(true);
  });
});
