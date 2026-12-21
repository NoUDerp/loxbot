import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer, setPlayerLocation, getBalance, addBalance } from '../db/repositories/players.js';
import { createTransit, getTransit } from '../db/repositories/transits.js';
import { setRouteState, upsertEdge } from '../db/repositories/routes.js';
import type { MovementDeps } from '../types.js';
import { beginTransit, completeTransit, reconcile } from './movement.js';

function makeDeps(now = 1000): MovementDeps & { calls: string[] } {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  upsertLocation(db, { id: '9', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 1 });
  createPlayer(db, { userId: 'u1', characterName: 'Doran', species: 's', locationId: '1', now: 1 });
  const calls: string[] = [];
  return {
    db,
    calls,
    now: () => now,
    grantView: vi.fn(async (u, c) => void calls.push(`grant:${u}:${c}`)),
    revokeView: vi.fn(async (u, c) => void calls.push(`revoke:${u}:${c}`)),
    announce: vi.fn(async (c) => void calls.push(`announce:${c}`)),
    schedule: vi.fn(),
    cancel: vi.fn(),
  };
}

describe('beginTransit', () => {
  it('rejects a move to an unreachable location', async () => {
    const deps = makeDeps();
    const res = await beginTransit(deps, 'u1', 'nope');
    expect(res.ok).toBe(false);
    expect(getTransit(deps.db, 'u1')).toBeUndefined();
  });

  it('rejects a move while already in transit', async () => {
    const deps = makeDeps();
    createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'travel', depart_at: 1, arrive_at: 2 });
    const res = await beginTransit(deps, 'u1', '2');
    expect(res.ok).toBe(false);
  });

  it('moves instantly within the same planet — no transit row, DM, or timer', async () => {
    const deps = makeDeps(1000);
    // explicit open edge with 0s base walk time, preserving the "instant same-planet hop" intent
    upsertEdge(deps.db, '1', '2', { methods: 'walk', walkSeconds: 0 });
    const res = await beginTransit(deps, 'u1', '2');
    expect(res).toMatchObject({ ok: true, instant: true, arriveAt: 1000 });
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2');
    expect(getTransit(deps.db, 'u1')).toBeUndefined();
    expect(deps.calls).toContain('revoke:u1:1');
    expect(deps.calls).toContain('grant:u1:2');
    expect(deps.schedule).not.toHaveBeenCalled();
  });

  it('schedules a timed trip across planets via an open route', async () => {
    const deps = makeDeps(1000);
    setRouteState(deps.db, '1', '9', 'open');
    const res = await beginTransit(deps, 'u1', '9');
    expect(res).toMatchObject({ ok: true, instant: false, arriveAt: 1000 + 60 * 1000 });
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBeNull();
    expect(getTransit(deps.db, 'u1')?.to_id).toBe('9');
    expect(deps.calls).toContain('revoke:u1:1');
    expect(deps.schedule).toHaveBeenCalledWith('u1', 60 * 1000, expect.any(Function));
  });
});

describe('completeTransit', () => {
  it('grants the destination view, sets location, clears transit, announces', async () => {
    const deps = makeDeps(1000);
    setPlayerLocation(deps.db, 'u1', null);
    createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'walk', depart_at: 0, arrive_at: 1000 });
    await completeTransit(deps, 'u1');
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2');
    expect(getTransit(deps.db, 'u1')).toBeUndefined();
    expect(deps.calls).toEqual(['grant:u1:2', 'announce:2']);
  });
});

describe('reconcile', () => {
  it('completes arrived trips and reschedules pending ones', async () => {
    const deps = makeDeps(5000);
    createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'walk', depart_at: 0, arrive_at: 4000 });
    setPlayerLocation(deps.db, 'u1', null);
    createPlayer(deps.db, { userId: 'u2', characterName: 'B', species: 's', locationId: null, now: 1 });
    createTransit(deps.db, { user_id: 'u2', from_id: '1', to_id: '2', method: 'walk', depart_at: 0, arrive_at: 9000 });
    await reconcile(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2'); // arrived
    expect(deps.schedule).toHaveBeenCalledWith('u2', 4000, expect.any(Function)); // 9000-5000
    const u2Call = vi.mocked(deps.schedule).mock.calls.find((c) => c[0] === 'u2');
    expect(u2Call).toBeDefined();
    await u2Call![2]();
    expect(getPlayer(deps.db, 'u2')?.current_location_id).toBe('2');
  });
});

function deps(db: Database.Database): MovementDeps {
  return {
    db,
    now: () => 1000,
    grantView: async () => {},
    revokeView: async () => {},
    announce: async () => {},
    schedule: () => {},
    cancel: () => {},
    refreshPresence: async () => {},
  };
}

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'plaza', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  upsertLocation(db, { id: 'market', planet: 'P', place: 'market', name: 'Market', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'plaza', now: 0 });
  return db;
}

describe('narration hints', () => {
  it('marks departures with the name and destination, arrivals with the name, and both with the acting player', async () => {
    const deps = makeDeps(1000);
    upsertEdge(deps.db, '1', '2', { methods: 'walk', walkSeconds: 0 });
    await beginTransit(deps, 'u1', '2');
    const hints = vi.mocked(deps.announce).mock.calls.map(([channel, , hint]) => [channel, hint]);
    expect(hints).toEqual([
      // What changed goes with each line (2026-12-21): where to, never where from.
      ['1', { kind: 'departure', keep: ['Doran', 'abrogate-mine'], actorId: 'u1', plain: '*Doran departs for abrogate-mine.*', summary: '🚶 Doran → abrogate-mine' }],
      ['2', { kind: 'arrival', keep: ['Doran'], actorId: 'u1', plain: '*Doran arrives.*', summary: '📍 Doran arrives' }],
    ]);
  });

  it('the narrator gets the name as typed; the plain line posted in its place has it escaped (2026-12-21)', async () => {
    const deps = makeDeps(1000);
    deps.db.prepare("UPDATE players SET character_name = '**Kes** [x]' WHERE user_id = 'u1'").run();
    upsertEdge(deps.db, '1', '2', { methods: 'walk', walkSeconds: 0 });
    await beginTransit(deps, 'u1', '2');
    upsertEdge(deps.db, '2', '9', { methods: 'walk', walkSeconds: 30 });
    await beginTransit(deps, 'u1', '9');
    const sent = vi.mocked(deps.announce).mock.calls.map(([, message, hint]) => [message, hint?.plain, hint?.keep, hint?.summary]);
    expect(sent).toEqual([
      ['***Kes** [x] departs for abrogate-mine.*', '*\\*\\*Kes\\*\\* \\[x] departs for abrogate-mine.*', ['**Kes** [x]', 'abrogate-mine'], '🚶 \\*\\*Kes\\*\\* \\[x] → abrogate-mine'],
      ['***Kes** [x] arrives.*', '*\\*\\*Kes\\*\\* \\[x] arrives.*', ['**Kes** [x]'], '📍 \\*\\*Kes\\*\\* \\[x] arrives'],
      ['***Kes** [x] departs, heading to kepler-dock.*', '*\\*\\*Kes\\*\\* \\[x] departs, heading to kepler-dock.*', ['**Kes** [x]', 'kepler-dock'], '🚶 \\*\\*Kes\\*\\* \\[x] → kepler-dock'],
    ]);
  });
});

describe('evictFromRooms on leave', () => {
  it('calls evictFromRooms with (userId, fromId) when leaving a location', async () => {
    const deps = makeDeps(1000);
    upsertEdge(deps.db, '1', '2', { methods: 'walk', walkSeconds: 30 });
    const evicted: [string, string][] = [];
    const res = await beginTransit(
      { ...deps, evictFromRooms: async (u, l) => { evicted.push([u, l]); } },
      'u1',
      '2',
    );
    expect(res.ok).toBe(true);
    expect(evicted).toContainEqual(['u1', '1']);
  });

  it('also evicts on an instant (zero-second) hop', async () => {
    const deps = makeDeps(1000);
    upsertEdge(deps.db, '1', '2', { methods: 'walk', walkSeconds: 0 });
    const evicted: [string, string][] = [];
    const res = await beginTransit(
      { ...deps, evictFromRooms: async (u, l) => { evicted.push([u, l]); } },
      'u1',
      '2',
    );
    expect(res.ok).toBe(true);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2'); // arrived instantly
    expect(evicted).toContainEqual(['u1', '1']);
  });
});

describe('beginTransit method + fare', () => {
  it('rejects vehicle on a walk-only edge', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk', walkSeconds: 30 });
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/vehicle/i);
  });

  it('rejects vehicle the player cannot afford', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 40 });
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle'); // balance 0
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/afford|fare/i);
    expect(getBalance(db, 'u1')).toBe(0);
  });

  it('charges the fare and travels on a valid vehicle hop', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 40 });
    addBalance(db, 'u1', 100);
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle');
    expect(r.ok).toBe(true);
    expect(r.fare).toBe(40);
    expect(getBalance(db, 'u1')).toBe(60);
  });
});
