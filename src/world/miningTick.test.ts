import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import type { MiningDeps, MiningSessionRow } from '../types.js';
import { giveItem } from './inventory.js';
import { reconcileMining, tickMining } from './mining.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Q', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function sess(playerId: string, endsAt: number): MiningSessionRow {
  return { player_id: playerId, location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: endsAt, accrued: 0 };
}
function stubDeps(db: Database.Database, now: number) {
  const announces: { channelId: string; message: string }[] = [];
  const deps: MiningDeps = { db, now: () => now, announce: async (channelId, message) => { announces.push({ channelId, message }); } };
  return { deps, announces };
}

describe('tickMining', () => {
  it('completes only sessions past ends_at and announces them', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1 * MIN));      // due at t=1min
    insertSession(db, sess('u2', 10 * MIN));     // not due yet
    const { deps, announces } = stubDeps(db, 2 * MIN);
    await tickMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();        // completed
    expect((getStack(db, 'player', 'u1', 'wood')?.quantity ?? 0)).toBeGreaterThan(0);
    expect(getSession(db, 'u2')).toMatchObject({ player_id: 'u2' }); // still active
    expect(announces.some((a) => a.channelId === 'loc1')).toBe(true);
  });
  it.each([
    [15, "<@u1> finishes gathering and collects 15 Wood, but can't carry the other 5."],
    [0, "<@u1> finishes gathering, but can't carry any more Wood: 20 left behind."],
  ])('with room for %i of 20, says what was left behind (2026-12-21)', async (room, line) => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 30 - room, 0);
    defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 30 });
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1 * MIN));
    const { deps, announces } = stubDeps(db, 2 * MIN); // 20 gathered
    await tickMining(deps);
    expect(announces).toEqual([{ channelId: 'loc1', message: line }]);
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(30);
  });
  it('does not announce a zero-yield completion', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1000));         // due, but accrual floors to 0
    const { deps, announces } = stubDeps(db, 2000);
    await tickMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(announces).toHaveLength(0);
  });
});

describe('reconcileMining', () => {
  it('finishes overdue sessions on startup', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1 * MIN));
    const { deps } = stubDeps(db, 5 * MIN);
    await reconcileMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
});
