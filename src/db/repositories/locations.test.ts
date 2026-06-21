import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocation,
  listActiveLocations,
  listActiveLocationsByPlanet,
  renameLocation,
  restoreLocation,
  retireLocation,
  upsertLocation,
} from './locations.js';

function seed() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 100 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 100 });
  upsertLocation(db, { id: '3', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 100 });
  return db;
}

describe('locations repo', () => {
  it('lists active locations and filters by planet', () => {
    const db = seed();
    expect(listActiveLocations(db).map((l) => l.id).sort()).toEqual(['1', '2', '3']);
    expect(listActiveLocationsByPlanet(db, 'abrogate').map((l) => l.id).sort()).toEqual(['1', '2']);
  });

  it('retire hides from active lists; restore brings it back', () => {
    const db = seed();
    retireLocation(db, '2');
    expect(listActiveLocations(db).map((l) => l.id).sort()).toEqual(['1', '3']);
    expect(getLocation(db, '2')?.state).toBe('retired');
    restoreLocation(db, '2');
    expect(getLocation(db, '2')?.state).toBe('active');
  });

  it('rename updates planet/place/name', () => {
    const db = seed();
    renameLocation(db, '1', { planet: 'kepler', place: 'pub', name: 'kepler-pub' });
    expect(getLocation(db, '1')).toMatchObject({ planet: 'kepler', place: 'pub', name: 'kepler-pub' });
  });

  it('upsertLocation reactivates a retired location', () => {
    const db = seed();
    retireLocation(db, '2');
    upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 100 });
    expect(getLocation(db, '2')?.state).toBe('active');
    expect(listActiveLocations(db).map((l) => l.id).sort()).toEqual(['1', '2', '3']);
  });
});
