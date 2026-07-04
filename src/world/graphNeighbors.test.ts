import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { setRouteState, upsertEdge } from '../db/repositories/routes.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { getNeighbors, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  // explicit open edges (no same-planet auto-adjacency)
  upsertEdge(db, '1', '2', { methods: 'walk' });
  upsertEdge(db, '1', '3', { methods: 'walk' });
  return db;
}

describe('getNeighbors (topology, weather-ignored)', () => {
  it('returns locations joined to it by an open edge', () => {
    const db = world();
    expect(getNeighbors(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });
  it('excludes cut routes and retired locations', () => {
    const db = world();
    setRouteState(db, '1', '2', 'cut');
    retireLocation(db, '3');
    expect(getNeighbors(db, '1')).toEqual([]);
  });
  it('includes a weather-blocked neighbor (weather is ignored for topology)', () => {
    const db = world();
    upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, '2', 'blizzard', 1);
    expect(getNeighbors(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
    // but getReachable still excludes the blocked one:
    expect(getReachable(db, '1').map((l) => l.id)).toEqual(['3']);
  });
});
