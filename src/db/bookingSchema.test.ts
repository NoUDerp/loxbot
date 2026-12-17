import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';

describe('shuttle_bookings migration (review, 2026-12-17)', () => {
  it("adds where a booking flies to a database made before, keeping its bookings (null: the next shuttle)", () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE shuttle_bookings (user_id TEXT PRIMARY KEY, route_id TEXT NOT NULL, booked_at INTEGER NOT NULL)');
    db.prepare("INSERT INTO shuttle_bookings VALUES ('u1', 'hub', 5)").run();
    applySchema(db);
    applySchema(db); // twice is harmless
    expect(db.prepare('SELECT * FROM shuttle_bookings').all()).toEqual([{ user_id: 'u1', route_id: 'hub', booked_at: 5, dest_location_id: null }]);
  });
});
