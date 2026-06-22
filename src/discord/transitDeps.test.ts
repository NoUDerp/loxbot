import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildTransitDeps } from './transitDeps.js';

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
