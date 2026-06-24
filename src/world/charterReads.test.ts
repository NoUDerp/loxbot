import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import type { TransitRouteRow } from '../types.js';
import { charterCost, charterableDestinations, ownedShips } from './charter.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'P', place: 'port', name: 'Port', now: 0 });
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.5, speed_multiplier: 0.5 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'hub', now: 0 });
  return db;
}

describe('ownedShips', () => {
  it('returns only kind=ship instances that have a ship_specs row', () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    createInstance(db, 'sword', 'player', 'u1', '[]'); // not a ship
    createInstance(db, 'scout', 'player', 'other', '[]'); // someone else's
    const ships = ownedShips(db, 'u1');
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ instanceId: shipId, itemId: 'scout', name: 'Scout', fuelMultiplier: 0.5, speedMultiplier: 0.5 });
  });
  it('excludes a kind=ship item with no ship_specs row', () => {
    const db = world();
    defineItem(db, { id: 'wreck', name: 'Wreck', description: '', rarity: 'common', value: 0, kind: 'ship', is_unique: 1, max_stack: 0 });
    createInstance(db, 'wreck', 'player', 'u1', '[]'); // ship kind but no specs
    expect(ownedShips(db, 'u1')).toHaveLength(0);
  });
});

describe('charterableDestinations', () => {
  it('lists other starports when the player is at a starport', () => {
    const db = world();
    createRoute(db, { id: 'hub', hub_location_id: 'hub', dest_location_id: '', vehicle_channel_id: 'veh', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
    createRoute(db, { id: 'far', hub_location_id: 'far', dest_location_id: '', vehicle_channel_id: 'veh2', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
    expect(charterableDestinations(db, 'u1').map((r) => r.id)).toEqual(['far']);
  });
  it('is empty when the player is not at a starport', () => {
    const db = world();
    createRoute(db, { id: 'far', hub_location_id: 'far', dest_location_id: '', vehicle_channel_id: 'veh2', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
    expect(charterableDestinations(db, 'u1')).toEqual([]);
  });
});

describe('charterCost', () => {
  it('scales fuel (ceil) and duration (round) by ship multipliers', () => {
    const route = { id: 'r', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'v', flight_duration: 60000, departure_interval: 0, boarding_window: 0, next_departure_at: 0, charter_fuel_cost: 11 } as TransitRouteRow;
    const ship = { instanceId: 1, itemId: 'scout', name: 'Scout', fuelMultiplier: 0.5, speedMultiplier: 0.5 };
    expect(charterCost(route, ship)).toEqual({ fuel: 6, durationMs: 30000 }); // ceil(11×0.5)=6, round(60000×0.5)=30000
  });
});
