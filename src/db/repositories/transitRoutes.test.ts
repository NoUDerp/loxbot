import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createRoute, getRoute, listRoutes, listRoutesFromHub, removeRoute, setNextDeparture } from './transitRoutes.js';
import type { TransitRouteRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const route: TransitRouteRow = {
  id: 'hub1:dest1', hub_location_id: 'hub1', dest_location_id: 'dest1', vehicle_channel_id: 'veh1',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

describe('transitRoutes repo', () => {
  it('creates, reads, and lists routes', () => {
    const db = freshDb();
    createRoute(db, route);
    expect(getRoute(db, 'hub1:dest1')).toMatchObject({ hub_location_id: 'hub1', flight_duration: 60 });
    expect(listRoutes(db)).toHaveLength(1);
  });
  it('lists routes from a hub', () => {
    const db = freshDb();
    createRoute(db, route);
    createRoute(db, { ...route, id: 'hub1:dest2', dest_location_id: 'dest2' });
    createRoute(db, { ...route, id: 'hub2:dest1', hub_location_id: 'hub2' });
    expect(listRoutesFromHub(db, 'hub1').map((r) => r.id).sort()).toEqual(['hub1:dest1', 'hub1:dest2']);
  });
  it('upserts on create and advances next_departure_at', () => {
    const db = freshDb();
    createRoute(db, route);
    setNextDeparture(db, 'hub1:dest1', 1300);
    expect(getRoute(db, 'hub1:dest1')?.next_departure_at).toBe(1300);
    createRoute(db, { ...route, flight_duration: 90 });
    expect(getRoute(db, 'hub1:dest1')?.flight_duration).toBe(90);
    expect(listRoutes(db)).toHaveLength(1);
    expect(getRoute(db, 'hub1:dest1')?.next_departure_at).toBe(1000);
  });
  it('removes a route', () => {
    const db = freshDb();
    createRoute(db, route);
    removeRoute(db, 'hub1:dest1');
    expect(getRoute(db, 'hub1:dest1')).toBeUndefined();
  });
});
