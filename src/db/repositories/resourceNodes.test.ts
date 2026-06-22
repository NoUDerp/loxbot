import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getNode, upsertNode } from './resourceNodes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('resourceNodes repo', () => {
  it('creates and reads a node', () => {
    const db = freshDb();
    upsertNode(db, 'loc1', 'wood', 100, 1000);
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ location_id: 'loc1', item_id: 'wood', amount: 100, last_update_at: 1000 });
    expect(getNode(db, 'loc1', 'iron')).toBeUndefined();
  });
  it('upserts amount and timestamp', () => {
    const db = freshDb();
    upsertNode(db, 'loc1', 'wood', 100, 1000);
    upsertNode(db, 'loc1', 'wood', 42.5, 5000);
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ amount: 42.5, last_update_at: 5000 });
  });
});
