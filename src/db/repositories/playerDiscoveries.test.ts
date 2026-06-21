import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addDiscovery, hasDiscovery, listDiscoveries } from './playerDiscoveries.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('playerDiscoveries repo', () => {
  it('records and lists discoveries per user', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    addDiscovery(db, 'u1', 'loc2', 100);
    addDiscovery(db, 'u2', 'loc3', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['loc1', 'loc2']);
    expect(listDiscoveries(db, 'u2')).toEqual(['loc3']);
  });

  it('hasDiscovery reflects state', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    expect(hasDiscovery(db, 'u1', 'loc1')).toBe(true);
    expect(hasDiscovery(db, 'u1', 'loc2')).toBe(false);
  });

  it('addDiscovery is idempotent and preserves the first timestamp', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    addDiscovery(db, 'u1', 'loc1', 200);
    expect(listDiscoveries(db, 'u1')).toEqual(['loc1']);
    const row = db.prepare('SELECT discovered_at FROM player_discoveries WHERE user_id = ? AND location_id = ?').get('u1', 'loc1') as { discovered_at: number };
    expect(row.discovered_at).toBe(100);
  });
});
