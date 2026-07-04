import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { adjustMood } from './mood.js';
import { resolveEncounter } from './encounters.js';

// constant rng: same roll for every call, regardless of mood
const constant = () => 0.5;

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
  setLocationBiome(db, 'loc1', 'waste');
  // No weather set -> combatMod defaults to 1.0.
  // success_chance 0.5: high mood (x1.15) -> effSuccess 0.575 > 0.5 roll -> win.
  //                     low mood  (x0.85) -> effSuccess 0.425 < 0.5 roll -> loss.
  // death_chance 0 guarantees a loss resolves to 'escaped', never 'died'.
  setBiomeEncounter(db, { id: 'beast', biome: 'waste', name: 'Beast', kind: 'monster', success_chance: 0.5, death_chance: 0, max_spawns: 5, regen_rate: 0 });
  createPlayer(db, { userId: 'hi', characterName: 'Hi', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'lo', characterName: 'Lo', species: 's', locationId: 'loc1', now: 0 });
  // Each player gets its own spawn slice so one attempt can't starve the other.
  upsertSpawn(db, 'loc1', 'beast', 5, 0);
  return db;
}

describe('mood factor folded into encounter resolution', () => {
  it('high mood (100/100) tips a marginal 0.5 roll into a win', () => {
    const db = world();
    adjustMood(db, 'hi', { happiness: 50, energy: 50 }); // 50/50 -> 100/100, factor 1.15
    const out = resolveEncounter(db, 'hi', 'monster', 'beast', 1000, constant);
    expect(out.outcome).toBe('won');
  });

  it('low mood (0/0) tips the same marginal 0.5 roll into an escape', () => {
    const db = world();
    adjustMood(db, 'lo', { happiness: -50, energy: -50 }); // 50/50 -> 0/0, factor 0.85
    const out = resolveEncounter(db, 'lo', 'monster', 'beast', 1000, constant);
    expect(out.outcome).toBe('escaped');
  });
});
