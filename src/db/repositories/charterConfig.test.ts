import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createRoute, getRoute, setRouteCharterFuelCost } from './transitRoutes.js';
import { getFuelItemId, setFuelItemId } from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('route charter fuel cost', () => {
  it('defaults to 0 and is set by setRouteCharterFuelCost', () => {
    const db = freshDb();
    createRoute(db, {
      id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
      flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0,
    });
    expect(getRoute(db, 'hub:dest')?.charter_fuel_cost).toBe(0);
    setRouteCharterFuelCost(db, 'hub:dest', 12);
    expect(getRoute(db, 'hub:dest')?.charter_fuel_cost).toBe(12);
  });
});

describe('fuel_item_id config', () => {
  it('is undefined until set, then readable', () => {
    const db = freshDb();
    expect(getFuelItemId(db)).toBeUndefined();
    setFuelItemId(db, 'fuel_cell');
    expect(getFuelItemId(db)).toBe('fuel_cell');
  });
});
