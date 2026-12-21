import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { insertSession } from '../db/repositories/miningSessions.js';
import type { MiningSessionRow } from '../types.js';
import { adjustMood } from './mood.js';
import { completeSession } from './mining.js';

const MIN = 60000; // ms per minute

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  // extraction 20/min, alone for 1 minute -> accrued 20. No weather -> loot_modifier 1.0.
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 20, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function sess(): MiningSessionRow {
  return { player_id: 'u1', location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('mood factor folded into mining haul', () => {
  it('default mood (50/50, factor 1.0) deposits floor(accrued)', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN); // accrued 20 x 1.0
    expect(r?.deposited).toBe(20);
  });

  it('high mood (100/100, factor 1.15) deposits floor(accrued x 1.15), more than default', () => {
    const db = world();
    adjustMood(db, 'u1', { happiness: 50, energy: 50 }); // 50/50 -> 100/100
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN); // accrued 20 x 1.15 = 23.0
    expect(r?.deposited).toBe(23);
    expect(r?.deposited).toBeGreaterThan(20);
  });
});
