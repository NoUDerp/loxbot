import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import type { NarrationHint } from '../types.js';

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

describe('/gm player move (2026-12-21)', () => {
  it("announces the arrival with the name as typed for the narrator, escaped in the plain line", async () => {
    upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
    upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
    createPlayer(db, { userId: 'u1', characterName: '_Kes_', species: 's', locationId: 'dock', now: 0 });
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
    await gm.execute(interaction as never);
    expect(announced).toEqual([['pier', '*_Kes_ arrives.*', { kind: 'arrival', keep: ['_Kes_'], plain: '*\\_Kes\\_ arrives.*', summary: '📍 \\_Kes\\_ arrives' }]]);
  });
});
