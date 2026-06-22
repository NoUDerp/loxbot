import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode, upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import type { MiningSessionRow } from '../types.js';
import { settleNode } from './mining.js';

const MIN = 60000; // ms per minute

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  // regen 1/min, extraction 10/min, cap 100
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  return db;
}
function sess(playerId: string): MiningSessionRow {
  return { player_id: playerId, location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('settleNode', () => {
  it('regenerates while idle and caps at max', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 50, 0);
    settleNode(db, 'loc1', 'wood', 10 * MIN);   // +10
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(60);
    upsertNode(db, 'loc1', 'wood', 95, 0);
    settleNode(db, 'loc1', 'wood', 10 * MIN);   // 95+10 capped to 100
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(100);
  });
  it('extracts for a single miner', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // extract 10
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(90);
    expect(getSession(db, 'a')?.accrued).toBe(10);
  });
  it('splits 50/50 between two miners over the same window', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));
    insertSession(db, sess('b'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // extract 10, split 2
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(90);
    expect(getSession(db, 'a')?.accrued).toBe(5);
    expect(getSession(db, 'b')?.accrued).toBe(5);
  });
  it('gives staggered miners time-proportional shares', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));               // A starts at t=0
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // [0,1] N=1: A +10
    insertSession(db, sess('b'));               // B joins at t=1
    settleNode(db, 'loc1', 'wood', 2 * MIN);    // [1,2] N=2: each +5
    expect(getSession(db, 'a')?.accrued).toBe(15);
    expect(getSession(db, 'b')?.accrued).toBe(5);
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(80);
  });
  it('never goes negative when the pool empties', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 5, 0);
    insertSession(db, sess('a'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // wants 10, only 5
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(0);
    expect(getSession(db, 'a')?.accrued).toBe(5);
    settleNode(db, 'loc1', 'wood', 2 * MIN);    // empty: no change
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(0);
    expect(getSession(db, 'a')?.accrued).toBe(5);
  });
  it('no-ops when no node exists', () => {
    const db = world();
    settleNode(db, 'loc1', 'wood', 5 * MIN);
    expect(getNode(db, 'loc1', 'wood')).toBeUndefined();
  });
});
