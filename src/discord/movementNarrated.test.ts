import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { NARRATION_COLOR } from './aiIdentity.js';

// The narrator's arrival line, bringing in another character's name from story memory, as typed (review, 2026-12-30).
vi.mock('./narratedLine.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./narratedLine.js')>()),
  postNarrated: async (_db: unknown, _ch: string, _canonical: string, _hint: unknown, send: (t: string) => Promise<void>) => {
    await send('*Va_el steps off the shuttle, and Ma_rrow nods.*');
  },
}));
const { buildMovementDeps } = await import('./movementDeps.js');

describe('a narrated arrival (review, 2026-12-30)', () => {
  it("escapes every character's name in the narrator's line, not only the one it had to keep", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Ma_rrow', species: 's', locationId: 'dock', now: 0 });
    const send = vi.fn(async () => ({}));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) }, users: { fetch: vi.fn() } } as never;
    await buildMovementDeps(client, db).announce('dock', '*Va_el arrives.*', { kind: 'arrival', keep: ['Va_el'] });
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '*Va\\_el steps off the shuttle, and Ma\\_rrow nods.*' }],
      allowedMentions: { parse: [] },
    });
  });
});
