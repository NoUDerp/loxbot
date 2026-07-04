import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { upsertEdge, setRouteDuration } from '../db/repositories/routes.js';
import { getNeighbors, computeDuration, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'plaza', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  upsertLocation(db, { id: 'market', planet: 'P', place: 'market', name: 'Market', now: 0 });
  upsertLocation(db, { id: 'trail', planet: 'P', place: 'trail', name: 'Trail', now: 0 });
  return db;
}

describe('getNeighbors', () => {
  it('returns nothing without explicit edges (no same-planet auto-adjacency)', () => {
    const db = world();
    expect(getNeighbors(db, 'plaza')).toHaveLength(0);
  });

  it('returns only locations joined by an open edge', () => {
    const db = world();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle' });
    expect(getNeighbors(db, 'plaza').map((l) => l.id)).toEqual(['market']);
    expect(getNeighbors(db, 'trail')).toHaveLength(0);
  });

  it('returns empty for retired or unknown origin', () => {
    const db = world();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk' });
    expect(getNeighbors(db, 'plaza')).toHaveLength(1);
    retireLocation(db, 'plaza');
    expect(getNeighbors(db, 'plaza')).toHaveLength(0);
    expect(getReachable(db, 'plaza')).toHaveLength(0);
    expect(getNeighbors(db, 'nope')).toHaveLength(0);
  });
});

describe('computeDuration', () => {
  it('uses per-method edge seconds, falling back to config defaults', () => {
    const db = world();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', walkSeconds: 90, vehicleSeconds: 12 });
    expect(computeDuration(db, 'plaza', 'market', 'walk')).toBe(90);
    expect(computeDuration(db, 'plaza', 'market', 'vehicle')).toBe(12);
    upsertEdge(db, 'plaza', 'trail', { methods: 'walk' }); // no explicit seconds
    expect(computeDuration(db, 'plaza', 'trail', 'walk')).toBe(60); // walk default
    expect(computeDuration(db, 'plaza', 'trail')).toBe(60); // method defaults to walk
  });

  it('uses duration_override when walk_seconds is not set', () => {
    const db = world();
    setRouteDuration(db, 'plaza', 'market', 5);
    expect(computeDuration(db, 'plaza', 'market', 'walk')).toBe(5);
  });
});
