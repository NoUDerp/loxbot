import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight, listPassengers } from '../db/repositories/flights.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { insertSession, getSession } from '../db/repositories/miningSessions.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { aboardFlight, boardFlight, boardingFlightForRoute, routesFromHub } from './transit.js';
import { markWanted } from './law.js';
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
    const res = boardFlight(db, 'u1', 'hub:dest', 1000);
    expect(res.ok).toBe(false);
  });
  it('rejects a player not at the hub', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'elsewhere', now: 1 });
    expect(boardFlight(db, 'u2', 'hub:dest', 1000).ok).toBe(false);
  });
  it('boards a hub player during the boarding window', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardFlight(db, 'u1', 'hub:dest', 1000).ok).toBe(true);
    expect(listPassengers(db, 'hub:dest')).toEqual(['u1']);
  });
  it('rejects boarding a second flight while already manifested', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    boardFlight(db, 'u1', 'hub:dest', 1000);
    expect(boardFlight(db, 'u1', 'hub:dest', 1000).ok).toBe(false);
  });
  it('a wanted player cannot board a scheduled flight', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 900);
    const res = boardFlight(db, 'u1', 'hub:dest', 1000);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/wanted/i);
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

describe('boardFlight mining session', () => {
  it('boarding a flight ends an active mining session', () => {
    const db = world();
    // set up the hub location with a biome and a mineable resource
    upsertLocation(db, { id: 'hub', planet: 'terra', place: 'hub', name: 'terra-hub', now: 1 });
    setLocationBiome(db, 'hub', 'forest');
    defineItem(db, { id: 'wood', name: 'Wood', description: 'Raw wood', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 999 });
    setBiomeResource(db, {
      biome: 'forest', item_id: 'wood', method: 'gather',
      max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 60,
    });
    upsertNode(db, 'hub', 'wood', 50, 500);
    // give player an active mining session that started at t=500
    insertSession(db, { player_id: 'u1', location_id: 'hub', item_id: 'wood', method: 'gather', started_at: 500, ends_at: 60500, accrued: 5 });
    expect(getSession(db, 'u1')).toBeDefined();
    // open a boarding flight and board
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    const result = boardFlight(db, 'u1', 'hub:dest', 1000);
    expect(result.ok).toBe(true);
    // session must be gone after boarding
    expect(getSession(db, 'u1')).toBeUndefined();
  });
});
