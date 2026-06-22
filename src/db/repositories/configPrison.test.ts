import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addPrisonCell, getPrisonCells, getPrisonPlanet, removePrisonCell, setPrisonPlanet } from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('prison config', () => {
  it('round-trips the prison planet', () => {
    const db = freshDb();
    expect(getPrisonPlanet(db)).toBeUndefined();
    setPrisonPlanet(db, 'penal');
    setPrisonPlanet(db, 'gulag'); // upsert
    expect(getPrisonPlanet(db)).toBe('gulag');
  });
  it('manages prison cells as a deduped set', () => {
    const db = freshDb();
    addPrisonCell(db, 'c1');
    addPrisonCell(db, 'c1');
    addPrisonCell(db, 'c2');
    expect(getPrisonCells(db).sort()).toEqual(['c1', 'c2']);
    removePrisonCell(db, 'c1');
    expect(getPrisonCells(db)).toEqual(['c2']);
  });
});
