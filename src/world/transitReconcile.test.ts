import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { createRoute, getRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight, getFlight } from '../db/repositories/flights.js';
import type { TransitDeps, TransitRouteRow } from '../types.js';
import { reconcileTransit } from './transit.js';

const route: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

function makeDeps(now: number): TransitDeps {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, route);
  return {
    db,
    now: () => now,
    grantView: vi.fn(async () => {}),
    revokeView: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
  };
}

describe('reconcileTransit', () => {
  it('completes an in-flight flight whose arrival passed during downtime', async () => {
    const deps = makeDeps(5000);
    createPlayer(deps.db, { userId: 'u1', characterName: 'L', species: 's', locationId: null, now: 1 });
    createFlight(deps.db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    addPassenger(deps.db, 'hub:dest', 'u1');
    await reconcileTransit(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest');
    expect(getFlight(deps.db, 'hub:dest')).toBeUndefined();
  });

  it('rolls next_departure_at forward to the future, skipping missed empty departures', async () => {
    const deps = makeDeps(5000); // route.next_departure_at = 1000, interval 300
    await reconcileTransit(deps);
    const next = getRoute(deps.db, 'hub:dest')!.next_departure_at;
    expect(next).toBeGreaterThan(5000);
    expect((next - 1000) % 300).toBe(0); // advanced by whole intervals
  });

  it('departs then arrives a boarding flight when both deadlines passed during downtime', async () => {
    const deps = makeDeps(5000); // route.next_departure_at = 1000, depart 1000, arrive 1060 — both < 5000
    createPlayer(deps.db, { userId: 'u1', characterName: 'L', species: 's', locationId: 'hub', now: 1 });
    createFlight(deps.db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    addPassenger(deps.db, 'hub:dest', 'u1');
    await reconcileTransit(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest'); // departed (still at hub) then arrived
    expect(getFlight(deps.db, 'hub:dest')).toBeUndefined();
  });
});
