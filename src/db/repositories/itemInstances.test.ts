import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  createInstance, deleteInstance, getInstance, listInstances, moveInstance, setInstanceHistory,
} from './itemInstances.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('itemInstances repo', () => {
  it('creates an instance and returns its id', () => {
    const db = freshDb();
    const id = createInstance(db, 'excalibur', 'player', 'u1', '[]');
    expect(typeof id).toBe('number');
    expect(getInstance(db, id)).toMatchObject({ item_id: 'excalibur', holder_type: 'player', holder_id: 'u1', history: '[]' });
  });
  it('lists instances by holder', () => {
    const db = freshDb();
    createInstance(db, 'a', 'player', 'u1', '[]');
    createInstance(db, 'b', 'player', 'u1', '[]');
    createInstance(db, 'c', 'location', 'loc1', '[]');
    expect(listInstances(db, 'player', 'u1')).toHaveLength(2);
    expect(listInstances(db, 'location', 'loc1')).toHaveLength(1);
  });
  it('moves an instance and updates history', () => {
    const db = freshDb();
    const id = createInstance(db, 'a', 'player', 'u1', '[]');
    moveInstance(db, id, 'location', 'loc1');
    setInstanceHistory(db, id, '[{"event":"dropped","at":1}]');
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'location', holder_id: 'loc1', history: '[{"event":"dropped","at":1}]' });
  });
  it('deletes an instance', () => {
    const db = freshDb();
    const id = createInstance(db, 'a', 'player', 'u1', '[]');
    deleteInstance(db, id);
    expect(getInstance(db, id)).toBeUndefined();
  });
});
