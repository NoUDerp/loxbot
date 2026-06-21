import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { buildWeatherDeps } from './weatherDeps.js';

function fakeClient() {
  // channels.fetch returns null -> updatePinned/announceChange no-op safely
  return { channels: { fetch: vi.fn(async () => null) } } as never;
}

describe('buildWeatherDeps.onChange', () => {
  it('does not throw when the channel is missing (no-op)', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertCondition(db, { name: 'clear', emoji: '☀', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    const deps = buildWeatherDeps(fakeClient(), db);
    await expect(deps.onChange('loc1', null, 'clear')).resolves.toBeUndefined();
    await expect(deps.onChange('loc1', 'clear', 'storm')).resolves.toBeUndefined();
  });
  it('exposes now and rng', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const deps = buildWeatherDeps(fakeClient(), db);
    expect(typeof deps.now()).toBe('number');
    expect(deps.rng()).toBeGreaterThanOrEqual(0);
    expect(deps.rng()).toBeLessThan(1);
  });
});
