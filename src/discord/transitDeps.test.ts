import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildTransitDeps } from './transitDeps.js';
import { NARRATION_COLOR } from './aiIdentity.js';

function fakeClient() {
  return { channels: { fetch: vi.fn(async () => null) } } as never;
}

describe('buildTransitDeps', () => {
  it('exposes now and discord-effect functions that no-op safely on missing channels', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const deps = buildTransitDeps(fakeClient(), db);
    expect(typeof deps.now()).toBe('number');
    await expect(deps.announce('missing', 'hi')).resolves.toBeUndefined();
    await expect(deps.grantView('u1', 'missing')).resolves.toBeUndefined();
    await expect(deps.revokeView('u1', 'missing')).resolves.toBeUndefined();
  });
});

describe('shuttle lines (2026-12-17)', () => {
  it('posts shuttle announcements as narration cards, and the boarding notice as a signed line', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const send = vi.fn(async () => ({ id: 'm1', react: vi.fn(async () => {}) }));
    const channel = { isSendable: () => true, send };
    const deps = buildTransitDeps({ channels: { fetch: vi.fn(async () => channel) } } as never, db);
    await deps.announce('c1', 'A shuttle arrives, carrying Vael.');
    expect(send).toHaveBeenLastCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: 'A shuttle arrives, carrying Vael.' }],
      allowedMentions: { parse: [] },
    });
    // Its icon line on top (2026-12-28).
    await deps.announce('c1', 'The shuttle to Dest departs.', { summary: '🚀 Shuttle → Dest · 1 aboard' });
    expect(send).toHaveBeenLastCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**🚀 Shuttle → Dest · 1 aboard**\nThe shuttle to Dest departs.' }],
      allowedMentions: { parse: [] },
    });
    expect('openBoarding' in deps).toBe(false); // boarding is on the departures board now, never a new post
    expect(typeof deps.refreshBoard).toBe('function');
  });
});
