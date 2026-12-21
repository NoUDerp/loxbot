import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer, getBalance, getPlayer, listActivePlayersAt } from '../db/repositories/players.js';
import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getSession } from '../db/repositories/miningSessions.js';
import type { MovementDeps } from '../types.js';
import { departFor, vehicleFare } from './depart.js';
import { startSession } from './mining.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'forest', planet: 'P', place: 'forest', name: 'Forest', now: 0 });
  upsertLocation(db, { id: 'camp', planet: 'P', place: 'camp', name: 'Camp', now: 0 });
  upsertLocation(db, { id: 'far', planet: 'Q', place: 'far', name: 'Far Away', now: 0 });
  upsertEdge(db, 'forest', 'camp', { walkSeconds: 0 });
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  setLocationBiome(db, 'forest', 'forest');
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'forest', now: 0 });
  const announced: string[] = [];
  const deps: MovementDeps = {
    db, now: () => 120_000,
    grantView: async () => {}, revokeView: async () => {},
    announce: async (_c, m) => { announced.push(m); },
    schedule: () => {}, cancel: () => {},
  };
  return { db, deps, announced };
}

describe('departFor', () => {
  it('starts the journey to a reachable place', async () => {
    const { db, deps, announced } = setup();
    const r = await departFor(deps, 'u1', 'camp');
    expect(r).toMatchObject({ ok: true, instant: true });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('camp');
    expect(announced.join(' ')).toContain('Vael');
  });

  it("refuses a place that isn't reachable from here, and leaves a harvest running", async () => {
    const { db, deps } = setup();
    startSession(db, 'u1', 'gather', 'wood', 0);
    expect(await departFor(deps, 'u1', 'far')).toMatchObject({ ok: false, reason: "You can't travel there." });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('forest');
    expect(getSession(db, 'u1')).toBeTruthy();
  });

  it.each([
    ["a fare the player can't pay", 'walk,vehicle', /afford the fare/],
    ['a route with no vehicle', 'walk', /does not allow vehicles/],
  ])('refused for %s: the harvest goes on, with nothing put in the pack yet (2026-12-21)', async (_why, methods, reason) => {
    const { db, deps } = setup();
    upsertEdge(db, 'forest', 'camp', { walkSeconds: 0, methods, vehicleFare: 40 });
    startSession(db, 'u1', 'gather', 'wood', 0);
    const r = await departFor(deps, 'u1', 'camp', 'vehicle');
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(reason) });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('forest');
    expect(getSession(db, 'u1')).toBeTruthy();
    expect(getStack(db, 'player', 'u1', 'wood')).toBeUndefined();
    expect(r.harvested).toBeUndefined();
  });

  it('ends a harvest before leaving and reports what it left in your pack', async () => {
    const { db, deps } = setup();
    startSession(db, 'u1', 'gather', 'wood', 0);
    const r = await departFor(deps, 'u1', 'camp');
    expect(r.ok).toBe(true);
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(r.harvested).toBeGreaterThan(0);
  });

  it('a ride that takes time and is paid for: the harvest ends, its haul reported beside the fare', async () => {
    const { db, deps } = setup();
    upsertEdge(db, 'forest', 'camp', { methods: 'walk,vehicle', vehicleSeconds: 30, vehicleFare: 40 });
    addBalance(db, 'u1', 100);
    startSession(db, 'u1', 'gather', 'wood', 0);
    const r = await departFor(deps, 'u1', 'camp', 'vehicle');
    expect(r).toMatchObject({ ok: true, instant: false, fare: 40 });
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(r.harvested).toBeGreaterThan(0);
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(r.harvested);
  });

  it("reports what you couldn't carry as lost, not as pocketed (2026-12-21)", async () => {
    const { db, deps } = setup();
    defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 5 });
    startSession(db, 'u1', 'gather', 'wood', 0);
    expect(await departFor(deps, 'u1', 'camp')).toMatchObject({ ok: true, harvested: 5, lost: 15 });
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(5);
  });

  describe.each([['at once', 0], ['over time', 30]])('leaving is recorded before anything is posted (2026-12-21): a move that arrives %s', (_when, seconds) => {
    function ride() {
      const { db, deps } = setup();
      upsertEdge(db, 'forest', 'camp', { methods: 'walk,vehicle', vehicleSeconds: seconds, vehicleFare: 40 });
      addBalance(db, 'u1', 100);
      addDiscovery(db, 'u1', 'camp', 0); // a first visit would pay the drip
      return { db, deps, before: getBalance(db, 'u1') };
    }
    it('a harvest tried while the departure is being posted finds them gone', async () => {
      const { db, deps } = ride();
      const tries: boolean[] = [];
      await departFor({ ...deps, revokeView: async () => { tries.push(startSession(db, 'u1', 'gather', 'wood', 120_000).ok); } }, 'u1', 'camp', 'vehicle');
      expect(tries).toEqual([false]);
      expect(getSession(db, 'u1')).toBeUndefined();
    });
    it('the same ride asked for twice at once is paid for once', async () => {
      const { db, deps, before } = ride();
      const [a, b] = await Promise.all([departFor(deps, 'u1', 'camp', 'vehicle'), departFor(deps, 'u1', 'camp', 'vehicle')]);
      expect([a.ok, b.ok]).toEqual([true, false]);
      expect(getBalance(db, 'u1')).toBe(before - 40);
    });
    it('the list of who is there, refreshed as they go, no longer has them', async () => {
      const { db, deps } = ride();
      const there: string[][] = [];
      await departFor({ ...deps, refreshPresence: async (at) => { if (at === 'forest') there.push(listActivePlayersAt(db, at).map((p) => p.character_name)); } }, 'u1', 'camp', 'vehicle');
      expect(there).toEqual([[]]);
    });
  });

  it('a trip whose departure could not be fully shown still arrives', async () => {
    const { db, deps } = setup();
    upsertEdge(db, 'forest', 'camp', { walkSeconds: 30 });
    const scheduled: number[] = [];
    const leaving = departFor({ ...deps, schedule: (_u, ms) => { scheduled.push(ms); }, refreshPresence: async () => { throw new Error('Missing Access'); } }, 'u1', 'camp');
    await expect(leaving).rejects.toThrow('Missing Access');
    expect(scheduled).toEqual([30_000]);
  });

  it("a channel Discord won't open to them: they have still arrived, and are told so", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db, deps, announced } = setup();
    const r = await departFor({ ...deps, grantView: async () => { throw new Error('Missing Permissions'); } }, 'u1', 'camp');
    expect(r).toMatchObject({ ok: true, instant: true });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('camp');
    expect(announced).toContain('*Vael arrives.*');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('reports the vehicle fare only where a vehicle runs', () => {
    const { db } = setup();
    expect(vehicleFare(db, 'u1', 'camp')).toBeNull();
    upsertEdge(db, 'forest', 'camp', { walkSeconds: 0, methods: 'walk,vehicle', vehicleFare: 7 });
    expect(vehicleFare(db, 'u1', 'camp')).toBe(7);
  });
});
