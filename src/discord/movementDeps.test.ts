import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildMovementDeps } from './movementDeps.js';

describe('buildMovementDeps timer registry', () => {
  it('runs a scheduled callback, and cancel stops it', () => {
    vi.useFakeTimers();
    const db = new Database(':memory:');
    applySchema(db);
    const client = { channels: { fetch: vi.fn() }, users: { fetch: vi.fn() } } as never;
    const deps = buildMovementDeps(client, db);

    const ran = vi.fn();
    deps.schedule('u1', 1000, ran);
    deps.cancel('u1');
    vi.advanceTimersByTime(2000);
    expect(ran).not.toHaveBeenCalled();

    const ran2 = vi.fn();
    deps.schedule('u2', 1000, ran2);
    vi.advanceTimersByTime(2000);
    expect(ran2).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
