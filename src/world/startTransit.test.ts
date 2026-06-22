import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { getTransit } from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { startTransit } from './movement.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'A', planet: 'P', place: 'a', name: 'A', now: 0 });
  upsertLocation(db, { id: 'B', planet: 'Q', place: 'b', name: 'B', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'A', now: 0 });
  const calls: string[] = [];
  const deps: MovementDeps = {
    db,
    now: () => 1000,
    grantView: async () => { calls.push('grant'); },
    revokeView: async (_u, c) => { calls.push(`revoke:${c}`); },
    dmUser: async () => { calls.push('dm'); },
    announce: async () => { calls.push('announce'); },
    schedule: (_u, delay) => { calls.push(`schedule:${delay}`); },
    cancel: () => { calls.push('cancel'); },
  };
  return { db, deps, calls };
}

describe('startTransit', () => {
  it('writes the transit to the destination, nulls location, schedules completion', async () => {
    const { db, deps, calls } = setup();
    const arriveAt = await startTransit(deps, 'u1', 'A', 'B', 'charter', 30000);
    expect(arriveAt).toBe(1000 + 30000);
    expect(getTransit(db, 'u1')).toMatchObject({ from_id: 'A', to_id: 'B', method: 'charter', arrive_at: 31000 });
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
    expect(calls).toContain('revoke:A');
    expect(calls).toContain('schedule:30000');
  });
});
