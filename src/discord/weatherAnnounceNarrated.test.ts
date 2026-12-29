import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { NARRATION_COLOR } from './aiIdentity.js';

// The narrator's line for the change, as the AI would write it: the condition's name as typed.
vi.mock('./narratedLine.js', () => ({
  postNarrated: async (_db: unknown, _ch: string, _canonical: string, _hint: unknown, send: (t: string) => Promise<void>) => { await send('*Ha*ze settles over the dock.*'); },
}));
const { announceChange } = await import('./weatherDisplay.js');

describe('a narrated weather change (2026-12-29)', () => {
  it("escapes the condition's name inside the narrator's line, as movement lines escape names", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Ha*ze', emoji: '', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w4', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Ha*ze');
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**🌦️ Weather → Ha\\*ze**\n*Ha\\*ze settles over the dock.*' }],
      allowedMentions: { parse: [] },
    });
  });
});
