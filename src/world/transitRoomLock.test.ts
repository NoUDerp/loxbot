import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight } from '../db/repositories/flights.js';
import { createRoom, getRoom } from '../db/repositories/rooms.js';
import { lockOwnerRooms } from './rooms.js';
import { boardFlight, tickTransit } from './transit.js';
import type { TransitDeps, TransitRouteRow } from '../types.js';

function makeDeps(db: Database.Database, now: number): TransitDeps & { _set(t: number): void } {
  let current = now;
  return {
    db,
    now: () => current,
    grantView: async () => {},
    revokeView: async () => {},
    announce: async () => {},
    refreshPresence: async () => {},
    _set(t: number) { current = t; },
  };
}

// Outbound route: hub -> dest. Used to prove departure locks the owner's hub room.
const outbound: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

// Return route: dest -> hub. Used to prove arrival back at the hub unlocks the owner's room.
const inbound: TransitRouteRow = {
  id: 'dest:hub', hub_location_id: 'dest', dest_location_id: 'hub', vehicle_channel_id: 'veh2',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 9_000_000,
};

describe('transit room lock hooks', () => {
  it('locks the owner\'s hub room when their scheduled shuttle departs', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createRoute(db, outbound);
    createPlayer(db, { userId: 'owner', characterName: 'Vael', species: 's', locationId: 'hub', now: 1 });
    createRoom(db, { threadId: 't1', locationId: 'hub', ownerId: 'owner', name: 'Owner Room' });
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardFlight(db, 'owner', 'hub:dest', 1000).ok).toBe(true);
    expect(getRoom(db, 't1')?.locked).toBe(0);

    const deps = makeDeps(db, 1000);
    await tickTransit(deps); // departs — boarded owner leaves the hub

    expect(getRoom(db, 't1')?.locked).toBe(1);
  });

  it('unlocks the owner\'s hub room when their scheduled shuttle arrives back at the hub', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createRoute(db, inbound);
    createPlayer(db, { userId: 'owner', characterName: 'Vael', species: 's', locationId: 'dest', now: 1 });
    createRoom(db, { threadId: 't1', locationId: 'hub', ownerId: 'owner', name: 'Owner Room' });
    // Owner previously left the hub on foot, so the room is locked before the return flight lands.
    lockOwnerRooms(db, 'owner', 'hub');
    expect(getRoom(db, 't1')?.locked).toBe(1);

    createFlight(db, { route_id: 'dest:hub', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    addPassenger(db, 'dest:hub', 'owner');

    const deps = makeDeps(db, 1060);
    await tickTransit(deps); // arrives — owner returns to the hub

    expect(getRoom(db, 't1')?.locked).toBe(0);
  });

  it('asks to evict a departing passenger from rooms at the hub', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    createRoute(db, outbound);
    createPlayer(db, { userId: 'guest', characterName: 'Coriad', species: 's', locationId: 'hub', now: 1 });
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardFlight(db, 'guest', 'hub:dest', 1000).ok).toBe(true);

    const evicted: [string, string][] = [];
    const deps = { ...makeDeps(db, 1000), evictFromRooms: async (u: string, l: string) => { evicted.push([u, l]); } };
    await tickTransit(deps);

    expect(evicted).toEqual([['guest', 'hub']]);
  });
});
