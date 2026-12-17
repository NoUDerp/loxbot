import type { Db, TransitRouteRow } from '../../types.js';

export function createRoute(db: Db, row: TransitRouteRow): void {
  db.prepare(
    `INSERT INTO transit_routes
       (id, hub_location_id, dest_location_id, vehicle_channel_id, flight_duration, departure_interval, boarding_window, next_departure_at)
     VALUES (@id, @hub_location_id, @dest_location_id, @vehicle_channel_id, @flight_duration, @departure_interval, @boarding_window, @next_departure_at)
     ON CONFLICT(id) DO UPDATE SET
       -- Not dest_location_id: a shuttle boarding or in flight is going there (each boarding sets it anyway).
       hub_location_id = excluded.hub_location_id,
       vehicle_channel_id = excluded.vehicle_channel_id,
       flight_duration = excluded.flight_duration,
       departure_interval = excluded.departure_interval,
       boarding_window = excluded.boarding_window,
       next_departure_at = excluded.next_departure_at`,
  ).run(row);
}

export function getRoute(db: Db, id: string): TransitRouteRow | undefined {
  return db.prepare('SELECT * FROM transit_routes WHERE id = ?').get(id) as TransitRouteRow | undefined;
}

export function listRoutes(db: Db): TransitRouteRow[] {
  return db.prepare('SELECT * FROM transit_routes').all() as TransitRouteRow[];
}

export function listRoutesFromHub(db: Db, hubId: string): TransitRouteRow[] {
  return db.prepare('SELECT * FROM transit_routes WHERE hub_location_id = ?').all(hubId) as TransitRouteRow[];
}

export function removeRoute(db: Db, id: string): void {
  db.prepare('DELETE FROM transit_routes WHERE id = ?').run(id);
}

export function setNextDeparture(db: Db, id: string, ts: number): void {
  db.prepare('UPDATE transit_routes SET next_departure_at = ? WHERE id = ?').run(ts, id);
}

export function setRouteCharterFuelCost(db: Db, routeId: string, cost: number): void {
  db.prepare('UPDATE transit_routes SET charter_fuel_cost = ? WHERE id = ?').run(cost, routeId);
}

/** Every transit_routes row is a starport (it auto-serves all others by rotation). */
export function listStarports(db: Db): TransitRouteRow[] {
  return db.prepare('SELECT * FROM transit_routes ORDER BY id').all() as TransitRouteRow[];
}

export function setRouteDest(db: Db, id: string, destId: string): void {
  db.prepare('UPDATE transit_routes SET dest_location_id = ? WHERE id = ?').run(destId, id);
}

export function setRotation(db: Db, id: string, rotation: number): void {
  db.prepare('UPDATE transit_routes SET rotation = ? WHERE id = ?').run(rotation, id);
}
