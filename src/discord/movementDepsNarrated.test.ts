import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';

// With the narrator writing the line, that line is posted, never the hint's plain line (2026-12-21).
vi.mock('../ai/llmClient.js', async (orig) => ({ ...(await orig<typeof import('../ai/llmClient.js')>()), getAiClients: async () => ({}) }));
const narration = { line: 'Kes slips in out of the rain.' };
vi.mock('../ai/narrator.js', async (orig) => ({ ...(await orig<typeof import('../ai/narrator.js')>()), narrate: async () => narration.line }));
const { buildMovementDeps } = await import('./movementDeps.js');

describe('buildMovementDeps announce, narrated', () => {
  it("posts the narration, not the plain line", async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const send = vi.fn<(payload: unknown) => Promise<object>>(async () => ({}));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) }, users: { fetch: vi.fn() } } as never;
    await buildMovementDeps(client, db).announce('c1', '**Kes** arrives.*', { kind: 'arrival', keep: ['*Kes'], plain: '*\\*Kes arrives.*' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect((send.mock.calls[0][0] as { embeds: { description: string }[] }).embeds[0].description).toBe('*Kes slips in out of the rain.*');
  });

  it('escapes the names it had to keep, inside the italics, so they show as typed', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const send = vi.fn<(payload: unknown) => Promise<object>>(async () => ({}));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) }, users: { fetch: vi.fn() } } as never;
    narration.line = '*Kes_ shakes off the rain at the Dock; *Kes_ waves.';
    await buildMovementDeps(client, db).announce('c2', '**Kes_ arrives.*', { kind: 'arrival', keep: ['*Kes_'], plain: '*\\*Kes\\_ arrives.*' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect((send.mock.calls[0][0] as { embeds: { description: string }[] }).embeds[0].description)
      .toBe('*\\*Kes\\_ shakes off the rain at the Dock; \\*Kes\\_ waves.*');
  });
});
