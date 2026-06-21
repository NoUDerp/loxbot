import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addSpecies, listSpecies, removeSpecies, speciesExists } from './species.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('species repo', () => {
  it('adds, lists, checks, and removes species', () => {
    const db = freshDb();
    addSpecies(db, 'human');
    addSpecies(db, 'vulpine');
    addSpecies(db, 'human'); // idempotent
    expect(listSpecies(db).sort()).toEqual(['human', 'vulpine']);
    expect(speciesExists(db, 'human')).toBe(true);
    expect(speciesExists(db, 'martian')).toBe(false);
    removeSpecies(db, 'human');
    expect(speciesExists(db, 'human')).toBe(false);
  });
});
