import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';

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
