import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { weatherSummary } from './weather.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  setLocationBiome(db, 'loc1', 'desert');
  upsertCondition(db, { name: 'storm', emoji: '⛈', travel_multiplier: 2, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 0.7, description: 'Lightning everywhere.' });
  setLocationWeather(db, 'loc1', 'storm', 1);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
  return db;
}

describe('weatherSummary', () => {
  it('reports the current location condition and effect', () => {
    const db = world();
    const res = weatherSummary(db, 'u1');
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/storm/i);
    expect(res.message).toMatch(/×2/); // multiplier mentioned
  });
  it('handles a player with no character', () => {
    const db = world();
    const res = weatherSummary(db, 'nobody');
    expect(res.ok).toBe(false);
  });
  it('reports clear/no-weather locations gracefully', () => {
    const db = world();
    upsertLocation(db, { id: 'loc2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'loc2', now: 1 });
    const res = weatherSummary(db, 'u2');
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/no weather|clear|calm/i);
  });
}
);
