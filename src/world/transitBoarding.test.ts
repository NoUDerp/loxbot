import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight, listPassengers } from '../db/repositories/flights.js';
import { aboardFlight, boardFlight, boardingFlightForRoute, routesFromHub } from './transit.js';
import type { TransitRouteRow } from '../types.js';

const route: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, route);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'hub', now: 1 });
  return db;
}

describe('boardFlight', () => {
  it('rejects when there is no boarding flight open', () => {
    const db = world();
    const res = boardFlight(db, 'u1', 'hub:dest');
    expect(res.ok).toBe(false);
  });
  it('rejects a player not at the hub', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'elsewhere', now: 1 });
    expect(boardFlight(db, 'u2', 'hub:dest').ok).toBe(false);
  });
  it('boards a hub player during the boarding window', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardFlight(db, 'u1', 'hub:dest').ok).toBe(true);
    expect(listPassengers(db, 'hub:dest')).toEqual(['u1']);
  });
  it('rejects boarding a second flight while already manifested', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    boardFlight(db, 'u1', 'hub:dest');
    expect(boardFlight(db, 'u1', 'hub:dest').ok).toBe(false);
  });
});

describe('helpers', () => {
  it('routesFromHub lists routes departing a hub', () => {
    const db = world();
    expect(routesFromHub(db, 'hub').map((r) => r.id)).toEqual(['hub:dest']);
  });
  it('boardingFlightForRoute returns only boarding-phase flights', () => {
    const db = world();
    expect(boardingFlightForRoute(db, 'hub:dest')).toBeUndefined();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    expect(boardingFlightForRoute(db, 'hub:dest')).toBeUndefined();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardingFlightForRoute(db, 'hub:dest')).toBeDefined();
  });
  it('aboardFlight returns the in-flight route a passenger is on', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    addPassenger(db, 'hub:dest', 'u1');
    expect(aboardFlight(db, 'u1')?.route.id).toBe('hub:dest');
    expect(aboardFlight(db, 'u1')?.flight.phase).toBe('in_flight');
    expect(aboardFlight(db, 'nobody')).toBeNull();
  });
});
