import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeCondition, setTransition } from '../db/repositories/biomes.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import type { WeatherDeps } from '../types.js';
import { initWeather, tickWeather } from './weather.js';

function makeDeps(rngValue = 0.0): WeatherDeps & { changes: [string, string | null, string][] } {
  const db = new Database(':memory:');
  applySchema(db);
  setBiomeCondition(db, 'desert', 'clear', 1);
  setBiomeCondition(db, 'desert', 'sandstorm', 0); // weight 0 so rng 0 always picks 'clear'
  setTransition(db, 'desert', 'clear', 'sandstorm', 1); // from clear -> always sandstorm
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  setLocationBiome(db, '1', 'desert');
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 }); // no biome
  const changes: [string, string | null, string][] = [];
  return {
    db, changes,
    now: () => 1000,
    rng: () => rngValue,
    onChange: vi.fn(async (id, prev, next) => void changes.push([id, prev, next])),
  };
}

describe('initWeather', () => {
  it('seeds initial weather for biome locations and fires onChange(prev=null)', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);
    expect(getLocationWeather(deps.db, '1')).toMatchObject({ condition: 'clear', since: 1000 });
    expect(getLocationWeather(deps.db, '2')).toBeUndefined(); // no biome
    expect(deps.changes).toEqual([['1', null, 'clear']]);
  });
  it('does not reseed a location that already has weather', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);
    deps.changes.length = 0;
    await initWeather(deps);
    expect(deps.changes).toEqual([]);
  });
});

describe('tickWeather', () => {
  it('advances each biome location via nextCondition and fires onChange(prev,next)', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);            // -> '1' clear
    deps.changes.length = 0;
    await tickWeather(deps);            // clear -> sandstorm (only transition)
    expect(getLocationWeather(deps.db, '1')).toMatchObject({ condition: 'sandstorm', since: 1000 });
    expect(deps.changes).toEqual([['1', 'clear', 'sandstorm']]);
  });
  it('isolates a failing onChange so other locations still advance', async () => {
    const deps = makeDeps(0.0);
    upsertLocation(deps.db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
    setLocationBiome(deps.db, '3', 'desert');
    await initWeather(deps);
    deps.changes.length = 0;
    let calls = 0;
    deps.onChange = vi.fn(async (id) => { calls++; if (id === '1') throw new Error('boom'); });
    await tickWeather(deps);
    // both locations advanced in the DB despite one onChange throwing
    expect(getLocationWeather(deps.db, '1')?.condition).toBe('sandstorm');
    expect(getLocationWeather(deps.db, '3')?.condition).toBe('sandstorm');
    expect(calls).toBe(2);
  });
});
