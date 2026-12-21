import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import type { NarrationHint } from '../types.js';
import { startSession } from '../world/mining.js';

// `/gm player move` announces the arrival like a move does: the plain line has the name escaped (2026-12-21).
const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const announced: [string, string, NarrationHint | undefined][] = [];
vi.mock('../discord/movementDeps.js', () => ({
  buildMovementDeps: () => ({
    db,
    now: () => 0,
    grantView: async () => {},
    revokeView: async () => {},
    announce: async (c: string, m: string, h?: NarrationHint) => void announced.push([c, m, h]),
    schedule: () => {},
    cancel: () => {},
    refreshPresence: async () => {},
  }),
}));
const { default: gm } = await import('./gm.js');

const interaction = {
  guildId: 'g1',
  client: {},
  member: { permissions: { has: () => true }, roles: { cache: new Map() } },
  user: { id: 'gm1' },
  options: {
    getSubcommandGroup: () => 'player',
    getSubcommand: () => 'move',
    getUser: () => ({ id: 'u1' }),
    getChannel: () => ({ id: 'pier' }),
  },
  editReply: async () => {},
};

describe('/gm player move (2026-12-21)', () => {
  it("announces the arrival with the name as typed for the narrator, escaped in the plain line", async () => {
    upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
    upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
    createPlayer(db, { userId: 'u1', characterName: '_Kes_', species: 's', locationId: 'dock', now: 0 });
    await gm.execute(interaction as never);
    expect(announced).toEqual([['pier', '*_Kes_ arrives.*', { kind: 'arrival', keep: ['_Kes_'], plain: '*\\_Kes\\_ arrives.*', summary: '📍 \\_Kes\\_ arrives' }]]);
  });

  it('ends a harvest where they were, and they keep the haul', async () => {
    setPlayerLocation(db, 'u1', 'dock');
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    setLocationBiome(db, 'dock', 'plain');
    setBiomeResource(db, { biome: 'plain', item_id: 'ore', method: 'mine', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
    expect(startSession(db, 'u1', 'mine', 'ore', Date.now() - 60_000).ok).toBe(true);
    await gm.execute(interaction as never);
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(10);
  });
});
