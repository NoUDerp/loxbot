import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getBiomeEncounter, listBiomeEncounters, removeBiomeEncounter, setBiomeEncounter } from './biomeEncounters.js';
import type { BiomeEncounterRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const wolf: BiomeEncounterRow = { id: 'wolf', biome: 'waste', name: 'Rust Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.3, max_spawns: 5, regen_rate: 1 };
const vault: BiomeEncounterRow = { id: 'vault', biome: 'ruins', name: 'Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.1, max_spawns: 2, regen_rate: 0.5 };

describe('biomeEncounters repo', () => {
  it('sets, reads, and lists by biome', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    setBiomeEncounter(db, vault);
    expect(getBiomeEncounter(db, 'wolf')).toMatchObject({ name: 'Rust Wolf', kind: 'monster', success_chance: 0.6 });
    expect(listBiomeEncounters(db, 'waste')).toHaveLength(1);
    expect(listBiomeEncounters(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    setBiomeEncounter(db, { ...wolf, death_chance: 0.5 });
    expect(getBiomeEncounter(db, 'wolf')?.death_chance).toBe(0.5);
    expect(listBiomeEncounters(db)).toHaveLength(1);
  });
  it('removes an encounter', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    removeBiomeEncounter(db, 'wolf');
    expect(getBiomeEncounter(db, 'wolf')).toBeUndefined();
  });
});
