import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createCorpse, deleteCorpse, getCorpse, listCorpsesAt } from './corpses.js';
import { defineItem } from './itemDefs.js';
import { giveItem, holderContents } from '../../world/inventory.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('corpses repo', () => {
  it('creates, reads, lists by location, and deletes', () => {
    const db = freshDb();
    const id = createCorpse(db, { location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    expect(typeof id).toBe('number');
    expect(getCorpse(db, id)).toMatchObject({ location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    createCorpse(db, { location_id: 'loc1', owner_id: 'u2', died_at: 200 });
    createCorpse(db, { location_id: 'other', owner_id: 'u3', died_at: 300 });
    expect(listCorpsesAt(db, 'loc1')).toHaveLength(2);
    deleteCorpse(db, id);
    expect(getCorpse(db, id)).toBeUndefined();
  });
  it('supports corpse as an item holder (3A tables reused)', () => {
    const db = freshDb();
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    const id = createCorpse(db, { location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 5, 0);
    expect(holderContents(db, { type: 'corpse', id: String(id) }).stacks).toEqual([{ itemId: 'ore', quantity: 5, name: 'Ore', rarity: 'common' }]);
  });
});
