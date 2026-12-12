import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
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

  it('ends a harvest before leaving and reports what it left in your pack', async () => {
    const { db, deps } = setup();
    startSession(db, 'u1', 'gather', 'wood', 0);
    const r = await departFor(deps, 'u1', 'camp');
    expect(r.ok).toBe(true);
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(r.harvested).toBeGreaterThan(0);
  });

  it('reports the vehicle fare only where a vehicle runs', () => {
    const { db } = setup();
    expect(vehicleFare(db, 'u1', 'camp')).toBeNull();
    upsertEdge(db, 'forest', 'camp', { walkSeconds: 0, methods: 'walk,vehicle', vehicleFare: 7 });
    expect(vehicleFare(db, 'u1', 'camp')).toBe(7);
  });
});
