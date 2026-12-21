import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { setCarryLimitKg } from '../db/repositories/config.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';

// What /mine and /gather say as they start (2026-12-21): with no room in the pack, where the haul will go.
let db: Db;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { runHarvest } = await import('./harvestFlow.js');

async function mine(base: number) {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'pit', planet: 'P', place: 'pit', name: 'Pit', now: 0 });
  setLocationBiome(db, 'pit', 'rock');
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 5000 });
  setBiomeResource(db, { biome: 'rock', item_id: 'ore', method: 'mine', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'pit', now: 0 });
  setCarryLimitKg(db, { base, perEnergy: 0 });
  const replies: string[] = [];
  await runHarvest({ guildId: 'g1', user: { id: 'u1' }, editReply: async (o: { content: string }) => { replies.push(o.content); } } as never, 'mine');
  return replies.at(-1);
}

describe('/mine starting', () => {
  it('with room for one more', async () => {
    expect(await mine(5)).toBe("Mining Ore — ready in ~10 min. You'll collect your share when it finishes.");
  });
  it('with no room for even one', async () => {
    expect(await mine(4)).toBe("Your pack is full, so what you gather will be left on the ground. Mining Ore — ready in ~10 min. You'll collect your share when it finishes.");
  });
});
