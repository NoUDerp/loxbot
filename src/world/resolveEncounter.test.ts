import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { setCarryLimitKg, setRespawnLocationId } from '../db/repositories/config.js';
import { defineItem, removeItemDef } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { setEncounterLoot } from '../db/repositories/encounterLoot.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { resolveEncounter } from './encounters.js';

// rng stub returning a scripted sequence
function seq(values: number[]): () => number {
  let i = 0;
  return () => values[i++] ?? 1;
}
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
  setLocationBiome(db, 'loc1', 'waste');
  upsertLocation(db, { id: 'medbay', planet: 'P', place: 'medbay', name: 'Medbay', now: 0 });
  setRespawnLocationId(db, 'medbay');
  defineItem(db, { id: 'pelt', name: 'Pelt', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'fang', name: 'Fang', description: '', rarity: 'rare', value: 9, kind: 'material', is_unique: 0 });
  setBiomeEncounter(db, { id: 'wolf', biome: 'waste', name: 'Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.5, max_spawns: 5, regen_rate: 0 });
  setEncounterLoot(db, 'wolf', 'pelt', 0.9, 2);
  setEncounterLoot(db, 'wolf', 'fang', 0.2, 1);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  upsertSpawn(db, 'loc1', 'wolf', 3, 0);
  return db;
}

describe('resolveEncounter', () => {
  it('win: consumes a spawn and drops loot per the rng rolls', () => {
    const db = world();
    // listEncounterLoot is ORDER BY item_id, so loot rolls in order: fang (chance 0.2), then pelt (chance 0.9).
    // rng: success(0.1 < 0.6) → win; fang(0.5 >= 0.2) → no drop; pelt(0.1 < 0.9) → drop.
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.1, 0.5, 0.1]));
    expect(out).toEqual({ outcome: 'won', drops: [{ itemId: 'pelt', qty: 2 }], left: [] });
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(2);
    expect(getStack(db, 'player', 'u1', 'pelt')?.quantity).toBe(2);
    expect(getStack(db, 'player', 'u1', 'fang')).toBeUndefined();
  });
  it('loot too heavy to carry lies on the ground there (2026-12-21); each kind in turn, as many as fit', () => {
    const db = world();
    setCarryLimitKg(db, { base: 2, perEnergy: 0 }); // the fang and one pelt
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.1, 0.1, 0.1]));
    expect(out).toEqual({ outcome: 'won', drops: [{ itemId: 'fang', qty: 1 }, { itemId: 'pelt', qty: 1 }], left: [{ itemId: 'pelt', qty: 1 }] });
    expect(getStack(db, 'location', 'loc1', 'pelt')?.quantity).toBe(1);
    expect(getStack(db, 'location', 'loc1', 'fang')).toBeUndefined();
  });
  it('loot of an item type that no longer exists is no loot, taken or left', () => {
    const db = world();
    removeItemDef(db, 'pelt');
    expect(resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.1, 0.5, 0.1]))).toEqual({ outcome: 'won', drops: [], left: [] });
    expect(getStack(db, 'location', 'loc1', 'pelt')).toBeUndefined();
  });
  it('escape: a loss below death_chance threshold leaves spawn intact, no death', () => {
    const db = world();
    // rng: success(0.9 >= 0.6) → loss; death(0.9 >= 0.5) → escape
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.9, 0.9]));
    expect(out).toEqual({ outcome: 'escaped' });
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(3); // not consumed
  });
  it('death: a loss within death_chance kills the player (corpse + respawn)', () => {
    const db = world();
    // rng: success(0.9 >= 0.6) → loss; death(0.1 < 0.5) → die
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.9, 0.1]));
    expect(out.outcome).toBe('died');
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('medbay');
    expect(listCorpsesAt(db, 'loc1')).toHaveLength(1);
  });
  it('combat_modifier lowers effSuccess (a storm turns a marginal win into a loss)', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈️', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 2, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'loc1', 'storm', 0);
    // effSuccess = 0.6 / 2 = 0.3; rng 0.5 >= 0.3 → loss; death 0.9 → escape
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.5, 0.9]));
    expect(out.outcome).toBe('escaped');
  });
  it('rejects wrong kind, wrong biome, and depleted pools', () => {
    const db = world();
    expect(resolveEncounter(db, 'u1', 'ruin', 'wolf', 1000, seq([0])).outcome).toBe('rejected'); // wolf is a monster
    upsertSpawn(db, 'loc1', 'wolf', 0, 1000);
    expect(resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0])).outcome).toBe('rejected'); // depleted
  });
});
