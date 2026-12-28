import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { NARRATION_COLOR } from './aiIdentity.js';
import { buildMiningDeps } from './miningDeps.js';
import { buildMovementDeps } from './movementDeps.js';

/** Icons on every post that changes something (2026-12-28): the real posters send cards with the icon line and pings. */
function client() {
  const send = vi.fn(async () => ({ id: 'm1', channelId: 'c1' }));
  return { send, client: { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } } as never };
}
const db = () => {
  const d = new Database(':memory:');
  applySchema(d);
  return d;
};

describe('cards from the mining and movement posters', () => {
  it("a harvest's end: a card with its icon line, pinging the player", async () => {
    const c = client();
    const d = db();
    await buildMiningDeps(c.client, d).announce('c1', '*Marrow finishes mining.*', { summary: '⛏️ Marrow finishes mining', ping: 'u1' });
    // Not kept for story memory (review): mining spots would fill it, and set off folds, with game lines.
    const { newestSceneRows } = await import('../db/repositories/sceneLines.js');
    expect(newestSceneRows(d, 'c1', 5)).toEqual([]);
    expect(c.send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**⛏️ Marrow finishes mining**\n*Marrow finishes mining.*' }],
      allowedMentions: { users: ['u1'] },
      content: '<@u1>',
    });
  });

  it("a death through movement's card: never narrated, the icon line on top, pinging them", async () => {
    const c = client();
    const deps = buildMovementDeps(c.client, db());
    await deps.card!('c1', '*Marrow is slain by Rock Mite.*', { summary: '💀 Marrow is slain by a Rock Mite', ping: 'u1' });
    expect(c.send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**💀 Marrow is slain by a Rock Mite**\n*Marrow is slain by Rock Mite.*' }],
      allowedMentions: { users: ['u1'] },
      content: '<@u1>',
    });
  });
});
