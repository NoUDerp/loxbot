import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { createPlayer, getPlayer, setImprisoned } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute, setRouteCharterFuelCost } from '../db/repositories/transitRoutes.js';
import { setFuelItemId } from '../db/repositories/config.js';
import { getTransit } from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { beginCharter } from './charter.js';
import { startSession } from './mining.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'P', place: 'port', name: 'Port', now: 0 });
  upsertLocation(db, { id: 'dest', planet: 'Q', place: 'moon', name: 'Moon', now: 0 });
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1, max_stack: 0 });
  defineItem(db, { id: 'fuel', name: 'Fuel', description: '', rarity: 'common', value: 5, kind: 'fuel', is_unique: 0, max_stack: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  setFuelItemId(db, 'fuel');
  // hub and dest are both starports; charter flies hub -> dest.
  createRoute(db, { id: 'hub', hub_location_id: 'hub', dest_location_id: '', vehicle_channel_id: 'veh', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
  createRoute(db, { id: 'dest', hub_location_id: 'dest', dest_location_id: '', vehicle_channel_id: 'veh2', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
  setRouteCharterFuelCost(db, 'hub', 10);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'hub', now: 0 });
  return db;
}
function stubDeps(db: Database.Database): MovementDeps {
  return {
    db, now: () => 1000,
    grantView: async () => {}, revokeView: async () => {}, announce: async () => {},
    schedule: () => {}, cancel: () => {},
  };
}

describe('beginCharter', () => {
  it('consumes fuel and starts a transit to the route destination', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    const r = await beginCharter(stubDeps(db), 'u1', 'dest', shipId);
    expect(r.ok).toBe(true);
    expect(r.arriveAt).toBe(1000 + 60000); // mult 1
    expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(15); // 25 - 10
    expect(getTransit(db, 'u1')).toMatchObject({ to_id: 'dest', method: 'charter' });
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
  });
  it("the departure's summary says it's by ship (2026-12-21)", async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    const summaries: unknown[] = [];
    await beginCharter({ ...stubDeps(db), announce: async (_c, _m, hint) => { summaries.push(hint?.summary); } }, 'u1', 'dest', shipId);
    expect(summaries).toEqual([expect.stringMatching(/^🚀 .+ → .+ · by ship$/)]);
  });
  it('rejects with insufficient fuel and consumes nothing / starts nothing', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 3, 0); // need 10
    const r = await beginCharter(stubDeps(db), 'u1', 'dest', shipId);
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(3);
    expect(getTransit(db, 'u1')).toBeUndefined();
  });
  describe('while harvesting at the starport (2026-12-21)', () => {
    /** Half a minute's gathering before take-off, 20 a minute: 10 of `item`. */
    function harvesting(fuel: number, item = 'wood') {
      const db = world();
      const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
      giveItem(db, { type: 'player', id: 'u1' }, 'fuel', fuel, 0);
      defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
      setLocationBiome(db, 'hub', 'forest');
      setBiomeResource(db, { biome: 'forest', item_id: item, method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 20, session_seconds: 600 });
      expect(startSession(db, 'u1', 'gather', item, 0).ok).toBe(true);
      return { db, fly: () => beginCharter({ ...stubDeps(db), now: () => 30_000 }, 'u1', 'dest', shipId) };
    }
    it('take-off ends the harvest, and the haul comes along', async () => {
      const { db, fly } = harvesting(25);
      expect(await fly()).toMatchObject({ ok: true, harvested: 10 });
      expect(getSession(db, 'u1')).toBeUndefined();
      expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(10);
    });
    it('the same flight confirmed twice at once burns the fuel once', async () => {
      const { db, fly } = harvesting(25);
      const [a, b] = await Promise.all([fly(), fly()]);
      expect([a.ok, b.ok]).toEqual([true, false]);
      expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(15);
    });
    it('a refused charter leaves it running', async () => {
      const { db, fly } = harvesting(3); // needs 10
      expect(await fly()).toEqual({ ok: false, reason: 'Not enough fuel (need 10).' });
      expect(getSession(db, 'u1')).toBeTruthy();
      expect(getStack(db, 'player', 'u1', 'wood')).toBeUndefined();
    });
    it('the fuel is burned first, so gathered fuel has the room it leaves', async () => {
      const { db, fly } = harvesting(25, 'fuel');
      defineItem(db, { id: 'fuel', name: 'Fuel', description: '', rarity: 'common', value: 5, kind: 'fuel', is_unique: 0, max_stack: 25 });
      const r = await fly();
      expect(r).toMatchObject({ ok: true, harvested: 10 });
      expect(r).not.toHaveProperty('lost');
      expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(25); // 25 - 10 + 10
    });
  });
  it('rejects when the player owns no such ship', async () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    expect((await beginCharter(stubDeps(db), 'u1', 'dest', 999)).ok).toBe(false);
  });
  it('rejects when not at the route hub', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    upsertLocation(db, { id: 'elsewhere', planet: 'Z', place: 'x', name: 'X', now: 0 });
    db.prepare("UPDATE players SET current_location_id = 'elsewhere' WHERE user_id = 'u1'").run();
    expect((await beginCharter(stubDeps(db), 'u1', 'dest', shipId)).ok).toBe(false);
  });
  it('rejects an imprisoned player', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    setImprisoned(db, 'u1', true);
    expect((await beginCharter(stubDeps(db), 'u1', 'dest', shipId)).ok).toBe(false);
  });
});
