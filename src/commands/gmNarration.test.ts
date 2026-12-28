import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getSceneLineCount } from '../ai/narration.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
vi.mock('../ai/llmClient.js', async (orig) => ({
  ...(await orig<typeof import('../ai/llmClient.js')>()),
  narrationClientStatus: async () => 'ready',
  aiSpendToday: async () => null,
}));
const { default: gm } = await import('./gm.js');
const { default: ai } = await import('./ai.js');

/** `/gm config narration` with these integer options, as a GM; the reply's text. */
async function narration(ints: Record<string, number | null>): Promise<string> {
  let reply = '';
  const interaction = {
    guildId: 'g1',
    member: { permissions: { has: () => true }, roles: { cache: new Map() } },
    user: { id: 'gm1' },
    options: {
      getSubcommandGroup: () => 'config',
      getSubcommand: () => 'narration',
      getBoolean: () => null,
      getInteger: (name: string) => ints[name] ?? null,
    },
    editReply: async (o: { content: string }) => { reply = o.content; },
  };
  await gm.execute(interaction as never);
  return reply;
}

describe('/gm config narration scene-lines (the scene so far, 2026-12-19)', () => {
  it('saves the count and says it; with no options, only shows it', async () => {
    expect(await narration({})).toContain('up to 12 recent lines');
    expect(await narration({ 'scene-lines': 2 })).toContain('up to 2 recent lines');
    expect(getSceneLineCount(db)).toBe(2);
    expect(await narration({ 'scene-lines': 0 })).toContain('sees no earlier lines and no story notes');
    expect(getSceneLineCount(db)).toBe(0);
    expect(await narration({})).toContain('sees no earlier lines and no story notes');
  });
});

describe('/ai status (the scene so far, 2026-12-19)', () => {
  it('says how many earlier lines the narrator sees', async () => {
    let reply = '';
    const interaction = {
      guildId: 'g1',
      member: { permissions: { has: () => true }, roles: { cache: new Map() } },
      user: { id: 'gm1' },
      options: { getSubcommandGroup: () => null, getSubcommand: () => 'status', getString: () => null },
      editReply: async (o: { content: string }) => { reply = o.content; },
    };
    await narration({ 'scene-lines': 3 });
    await ai.execute(interaction as never);
    expect(reply).toContain('The narrator sees up to 3 recent lines from the same place and its story notes, with no time limit.');
  });
});
