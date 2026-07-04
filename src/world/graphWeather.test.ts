import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { computeDuration, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  // explicit edges with 0s base walk time, preserving the "instant same-planet hop" intent
  upsertEdge(db, '1', '2', { methods: 'walk', walkSeconds: 0 });
  upsertEdge(db, '1', '3', { methods: 'walk', walkSeconds: 0 });
  upsertCondition(db, { name: 'clear', emoji: '', travel_multiplier: 1.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'storm', emoji: '', travel_multiplier: 2.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1.0, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  return db;
}

describe('weather-aware getReachable', () => {
  it('excludes destinations whose weather blocks travel', () => {
    const db = world();
    setLocationWeather(db, '2', 'blizzard', 1);
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['3']);
  });
  it('returns nothing when the origin is weathered-in', () => {
    const db = world();
    setLocationWeather(db, '1', 'blizzard', 1);
    expect(getReachable(db, '1')).toEqual([]);
  });
  it('is unaffected by non-blocking weather', () => {
    const db = world();
    setLocationWeather(db, '2', 'storm', 1);
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });
});

describe('weather-aware computeDuration', () => {
  it('adds a flat weather delay on top of an instant same-planet hop', () => {
    const db = world();
    setLocationWeather(db, '2', 'storm', 1); // 2.0x multiplier -> +30s flat delay
    expect(computeDuration(db, '1', '2')).toBe(30);
  });
  it('is instant with no adverse weather', () => {
    const db = world();
    expect(computeDuration(db, '1', '2')).toBe(0);
  });
});
