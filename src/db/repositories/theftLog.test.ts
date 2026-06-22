import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { insertTheftAttempt, lastStealAt, listRecentCaught } from './theftLog.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('theftLog repo', () => {
  it('records attempts and reports the thief last-attempt time', () => {
    const db = freshDb();
    expect(lastStealAt(db, 'thief')).toBeUndefined();
    insertTheftAttempt(db, { thief_id: 'thief', victim_id: 'v1', location_id: 'loc1', caught: 0, at: 1000 });
    insertTheftAttempt(db, { thief_id: 'thief', victim_id: 'v2', location_id: 'loc1', caught: 1, at: 5000 });
    expect(lastStealAt(db, 'thief')).toBe(5000);
    expect(lastStealAt(db, 'other')).toBeUndefined();
  });
  it('lists recent caught attempts (the Phase 4 wanted seam)', () => {
    const db = freshDb();
    insertTheftAttempt(db, { thief_id: 'a', victim_id: 'v', location_id: 'loc1', caught: 0, at: 1000 }); // success, not caught
    insertTheftAttempt(db, { thief_id: 'b', victim_id: 'v', location_id: 'loc1', caught: 1, at: 2000 }); // caught, old
    insertTheftAttempt(db, { thief_id: 'c', victim_id: 'v', location_id: 'loc1', caught: 1, at: 9000 }); // caught, recent
    const recent = listRecentCaught(db, 3000);
    expect(recent.map((r) => r.thief_id)).toEqual(['c']);
  });
});
