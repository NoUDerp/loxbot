import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getSpawn, upsertSpawn } from './encounterSpawns.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('encounterSpawns repo', () => {
  it('creates and reads a spawn pool', () => {
    const db = freshDb();
    upsertSpawn(db, 'loc1', 'wolf', 5, 1000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 5, last_update_at: 1000 });
    expect(getSpawn(db, 'loc1', 'none')).toBeUndefined();
  });
  it('upserts count + timestamp', () => {
    const db = freshDb();
    upsertSpawn(db, 'loc1', 'wolf', 5, 1000);
    upsertSpawn(db, 'loc1', 'wolf', 2.5, 9000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 2.5, last_update_at: 9000 });
  });
});
