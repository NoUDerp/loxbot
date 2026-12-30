import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { NARRATION_COLOR } from './aiIdentity.js';
import { inspectNarration } from '../ai/narration.js';

// The narrator's line for the change, as the AI would write it: the condition's name as typed. A name with a * in
// it never passes the narrator's keep check (it strips * and `), so an underscore is the case (review, 2026-12-30).
const given: { canonical: string; hint: { kind: string; keep: string[] } }[] = [];
vi.mock('./narratedLine.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./narratedLine.js')>()),
  postNarrated: async (_db: unknown, _ch: string, canonical: string, hint: { kind: string; keep: string[] }, send: (t: string) => Promise<void>) => {
    given.push({ canonical, hint });
    await send('*Acid_Rain settles over the dock, and Ma_rrow looks up.*');
  },
}));
const { announceChange } = await import('./weatherDisplay.js');

describe('a narrated weather change (2026-12-29)', () => {
  it("the narrator reads the name as typed; the posted line has it escaped, as gift and movement lines (review, 2026-12-30)", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Ma_rrow', species: 'human', locationId: 'dock', now: 0 });
    upsertCondition(db, { name: 'Acid_Rain', emoji: '<:acid_rain:123>', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 0, loot_modifier: 0, discovery_modifier: 0, description: '' });
    const send = vi.fn(async () => ({ id: 'w4', channelId: 'dock', delete: async () => {} }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await announceChange(client as never, db, 'dock', 'Acid_Rain');
    // Not the GM's emoji (review, 2026-12-30): copied into the narrator's line, it would post unescaped or broken.
    expect(given).toEqual([{ canonical: 'The weather shifts to **Acid_Rain**.', hint: { kind: 'weather', keep: ['Acid_Rain'] } }]);
    // The narrator's real check: its line, with the name as typed, passes; with the name escaped, it wouldn't.
    const req = { ...given[0].hint, kind: 'weather' as const, canonical: given[0].canonical };
    expect(inspectNarration('Acid_Rain settles over the dock.', req).line).toBe('Acid_Rain settles over the dock.');
    expect(inspectNarration('Acid\\_Rain settles over the dock.', req).reason).toBe('missing "Acid_Rain"');
    expect(send).toHaveBeenCalledWith({
      // A custom emoji left whole: a \\ inside <:acid_rain:123> would break it.
      embeds: [{ color: NARRATION_COLOR, description: '**<:acid_rain:123> Weather → Acid\\_Rain**\n*Acid\\_Rain settles over the dock, and Ma\\_rrow looks up.*' }],
      allowedMentions: { parse: [] },
    });
  });
});
