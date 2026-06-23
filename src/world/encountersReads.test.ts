import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { availableEncounters, settleSpawn } from './encounters.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
  setLocationBiome(db, 'loc1', 'waste');
  setBiomeEncounter(db, { id: 'wolf', biome: 'waste', name: 'Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.3, max_spawns: 5, regen_rate: 1 });
  setBiomeEncounter(db, { id: 'vault', biome: 'waste', name: 'Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.1, max_spawns: 2, regen_rate: 0.5 });
  setBiomeEncounter(db, { id: 'kraken', biome: 'ocean', name: 'Kraken', kind: 'monster', success_chance: 0.4, death_chance: 0.5, max_spawns: 1, regen_rate: 0.1 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('settleSpawn', () => {
  it('lazily creates the pool at max_spawns on first access', () => {
    const db = world();
    settleSpawn(db, 'loc1', 'wolf', 1000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 5, last_update_at: 1000 });
  });
  it('regenerates toward max and caps', () => {
    const db = world();
    upsertSpawn(db, 'loc1', 'wolf', 2, 0);
    settleSpawn(db, 'loc1', 'wolf', 2 * MIN);   // +2 → 4
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(4);
    upsertSpawn(db, 'loc1', 'wolf', 4.5, 0);
    settleSpawn(db, 'loc1', 'wolf', 2 * MIN);   // 4.5+2 capped to 5
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(5);
  });
});

describe('availableEncounters', () => {
  it('filters by location biome, kind, and settled count >= 1', () => {
    const db = world();
    expect(availableEncounters(db, 'u1', 'monster', 1000).map((e) => e.id)).toEqual(['wolf']); // ocean kraken excluded (wrong biome)
    expect(availableEncounters(db, 'u1', 'ruin', 1000).map((e) => e.id)).toEqual(['vault']);
  });
  it('excludes an encounter whose pool is below 1', () => {
    const db = world();
    upsertSpawn(db, 'loc1', 'wolf', 0, 1000); // depleted, no regen yet at the same instant
    expect(availableEncounters(db, 'u1', 'monster', 1000).map((e) => e.id)).toEqual([]);
  });
});
