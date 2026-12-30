import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setNarrationEnabled } from '../ai/narration.js';
import { NARRATION_COLOR } from './aiIdentity.js';
import { announceChange } from './weatherDisplay.js';

/** Icons on every post that changes something (2026-12-28): a weather change carries its own. */
describe('a weather change', () => {
  it('is a card with the condition\'s icon line on top', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setNarrationEnabled(db, false);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Rain', emoji: '🌧️', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w1', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Rain');
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**🌧️ Weather → Rain**\nThe weather shifts to **Rain** 🌧️.' }],
      allowedMentions: { parse: [] },
    });
  });

  it("escapes a GM's emoji in the line too, so a * can't turn the rest into italics (2026-12-28)", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setNarrationEnabled(db, false);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Haze', emoji: '*', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w2', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Haze');
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**\\* Weather → Haze**\nThe weather shifts to **Haze** \\*.' }],
      allowedMentions: { parse: [] },
    });
  });

  it("escapes a GM's condition name in the line too (2026-12-29)", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setNarrationEnabled(db, false);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Ha*ze', emoji: '', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w3', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Ha*ze');
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**🌦️ Weather → Ha\\*ze**\nThe weather shifts to **Ha\\*ze**.' }],
      allowedMentions: { parse: [] },
    });
  });
  it("leaves a GM's custom Discord emoji whole, in the line and the icon line (review, 2026-12-30)", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setNarrationEnabled(db, false);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Acid Rain', emoji: '<:acid_rain:123>', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w3', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Acid Rain');
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**<:acid_rain:123> Weather → Acid Rain**\nThe weather shifts to **Acid Rain** <:acid_rain:123>.' }],
      allowedMentions: { parse: [] },
    });
  });

  it('narration on but no narrator to be had: the escaped plain line, the emoji whole (review, 2026-12-30)', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setNarrationEnabled(db, true);
    createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Acid_Rain', emoji: '<:acid_rain:123>', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w6', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Acid_Rain');
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**<:acid_rain:123> Weather → Acid\\_Rain**\nThe weather shifts to **Acid\\_Rain** <:acid_rain:123>.' }],
      allowedMentions: { parse: [] },
    });
  });
});
