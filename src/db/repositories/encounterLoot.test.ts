import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { listEncounterLoot, removeEncounterLoot, setEncounterLoot } from './encounterLoot.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('encounterLoot repo', () => {
  it('sets and lists loot lines for an encounter', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    setEncounterLoot(db, 'wolf', 'fang', 0.2, 2);
    expect(listEncounterLoot(db, 'wolf').map((l) => l.item_id).sort()).toEqual(['fang', 'pelt']);
  });
  it('upserts a line on the same (encounter, item)', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    setEncounterLoot(db, 'wolf', 'pelt', 0.5, 3);
    const lines = listEncounterLoot(db, 'wolf');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ drop_chance: 0.5, qty: 3 });
  });
  it('removes all loot lines for an encounter', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    removeEncounterLoot(db, 'wolf');
    expect(listEncounterLoot(db, 'wolf')).toHaveLength(0);
  });
});
