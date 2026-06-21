import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocation, listActiveLocationsWithBiome, retireLocation, setLocationBiome, upsertLocation,
} from './locations.js';

function seed() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  return db;
}

describe('locations biome support', () => {
  it('defaults biome to null and sets it', () => {
    const db = seed();
    expect(getLocation(db, '1')?.biome).toBeNull();
    setLocationBiome(db, '1', 'desert');
    expect(getLocation(db, '1')?.biome).toBe('desert');
    setLocationBiome(db, '1', null);
    expect(getLocation(db, '1')?.biome).toBeNull();
  });

  it('lists only active locations that have a biome', () => {
    const db = seed();
    setLocationBiome(db, '1', 'desert');
    setLocationBiome(db, '2', 'tundra');
    retireLocation(db, '2');
    expect(listActiveLocationsWithBiome(db).map((l) => l.id)).toEqual(['1']);
  });

  it('re-upserting a location preserves its biome', () => {
    const db = seed();
    setLocationBiome(db, '1', 'desert');
    upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 2 });
    expect(getLocation(db, '1')?.biome).toBe('desert');
  });
});
