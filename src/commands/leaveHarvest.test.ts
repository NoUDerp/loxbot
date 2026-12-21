import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setCarryLimitKg } from '../db/repositories/config.js';
import { applySchema } from '../db/schema.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import type { Command, Db } from '../types.js';
import { startSession } from '../world/mining.js';

// `/move` and `/charter` say what became of a harvest that leaving ended (2026-12-21).
const NOW = 1_000_000_000;
let db: Db;
let answers: unknown[] = [];
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
vi.mock('../discord/reactionPrompt.js', () => ({ askChoice: async () => answers.shift() ?? null }));
vi.mock('../discord/movementDeps.js', () => ({
  buildMovementDeps: () => ({
    db, now: () => NOW,
    grantView: async () => {}, revokeView: async () => {}, announce: async () => {},
    schedule: () => {}, cancel: () => {},
  }),
}));
const { default: move } = await import('./move.js');
const { default: charter } = await import('./charter.js');

async function lastReply(command: Command): Promise<string> {
  let said = '';
  await command.execute({
    guildId: 'g1', client: {}, user: { id: 'u1' },
    editReply: async (r: { content?: string }) => { said = r.content ?? ''; },
  } as never);
  return said;
}

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  for (const id of ['dock', 'pier']) {
    upsertLocation(db, { id, planet: 'P', place: id, name: id, now: 0 });
    createRoute(db, { id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`, flight_duration: 60_000, departure_interval: 600_000, boarding_window: 60_000, next_departure_at: NOW + 600_000 });
  }
  upsertEdge(db, 'dock', 'pier', { walkSeconds: 0 });
  defineItem(db, { id: 'reed', name: 'Reed', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1 });
  setCarryLimitKg(db, { base: 4, perEnergy: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'dock', now: 0 });
  setLocationBiome(db, 'dock', 'marsh');
  setBiomeResource(db, { biome: 'marsh', item_id: 'reed', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  expect(startSession(db, 'u1', 'gather', 'reed', NOW - 60_000).ok).toBe(true); // 10 gathered by NOW, room for 4
});

describe('leaving in the middle of a harvest', () => {
  it('/move says what was pocketed and what was not', async () => {
    answers = ['pier'];
    expect(await lastReply(move)).toBe('You arrive at pier. You stop harvesting and pocket 4. The other 6 are left on the ground.');
  });

  it('/move says it for a trip that takes time too', async () => {
    upsertEdge(db, 'dock', 'pier', { walkSeconds: 30 });
    answers = ['pier'];
    expect(await lastReply(move)).toMatch(/^You set off for pier by walk\. .*You stop harvesting and pocket 4\. The other 6 are left on the ground\.$/);
  });

  it('/charter says it too', async () => {
    createInstance(db, 'scout', 'player', 'u1', '[]');
    answers = ['pier'];
    expect(await lastReply(charter)).toMatch(/^Chartered to pier — 0 fuel, arriving in ~-?\d+s\. You stop harvesting and pocket 4\. The other 6 are left on the ground\.$/);
  });
});
