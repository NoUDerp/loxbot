import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTOR, buildWorld } from '../ai/doEval/world.js';
import { setPlayerLocation } from '../db/repositories/players.js';
import type { Db } from '../types.js';

// /hunt's private reply: the story, with what changed in bold on top (2026-12-21); no narration, the plain line.
let db: Db;
vi.mock('../db/connection.js', async (original) => ({ ...(await original<typeof import('../db/connection.js')>()), getDb: () => db }));
const flavor = vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => null);
vi.mock('./narratedLine.js', async (original) => ({ ...(await original<typeof import('./narratedLine.js')>()), narrationFor: (...a: unknown[]) => flavor(...a) }));
const { runEncounter } = await import('./encounterFlow.js');

async function hunt(roll: number) {
  db = buildWorld();
  setPlayerLocation(db, ACTOR, 'abrogate-mine');
  const rolls = vi.spyOn(Math, 'random').mockReturnValue(roll);
  const replies: string[] = [];
  await runEncounter({ guildId: 'g1', user: { id: ACTOR }, client: {}, editReply: async (o: { content: string }) => { replies.push(o.content); } } as never, 'monster');
  rolls.mockRestore();
  return replies.at(-1)!;
}

describe('/hunt’s private reply', () => {
  beforeEach(() => flavor.mockReset());

  it('narrated: what changed in bold on top, the story below; never the old footer', async () => {
    flavor.mockResolvedValue('Kestrel fells the mite with one clean blow.');
    const won = await hunt(0);
    expect(won).toMatch(/^\*\*⚔️ Kestrel defeats a Rock Mite · 🎒 .*1× Glow Gland.*\*\*\n\*Kestrel fells the mite with one clean blow\.\*$/);
    expect(won).not.toContain('-#');
    const lost = await hunt(0.99);
    expect(lost).toBe('**🩸 Kestrel loses to a Rock Mite · escapes alive**\n*Kestrel fells the mite with one clean blow.*');
  });

  it('not narrated: the plain line, which already says it', async () => {
    flavor.mockResolvedValue(null);
    expect(await hunt(0)).toMatch(/^You best the Rock Mite! Loot: .*Glow Gland/);
    expect(await hunt(0.99)).toBe('You lose the fight with Rock Mite but barely escape with your life.');
  });
});
