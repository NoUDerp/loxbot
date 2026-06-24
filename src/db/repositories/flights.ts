import type { Db, FlightRow } from '../../types.js';

export function createFlight(db: Db, row: FlightRow): void {
  db.prepare(
    `INSERT INTO flights (route_id, kind, phase, depart_at, arrive_at, message_id)
     VALUES (@route_id, @kind, @phase, @depart_at, @arrive_at, @message_id)
     ON CONFLICT(route_id) DO UPDATE SET
       kind = excluded.kind, phase = excluded.phase,
       depart_at = excluded.depart_at, arrive_at = excluded.arrive_at,
       message_id = excluded.message_id`,
  ).run({ message_id: null, ...row });
}

export function setFlightMessage(db: Db, routeId: string, messageId: string): void {
  db.prepare('UPDATE flights SET message_id = ? WHERE route_id = ?').run(messageId, routeId);
}

export function getFlightByMessageId(db: Db, messageId: string): FlightRow | undefined {
  return db.prepare('SELECT * FROM flights WHERE message_id = ?').get(messageId) as FlightRow | undefined;
}

export function getFlight(db: Db, routeId: string): FlightRow | undefined {
  return db.prepare('SELECT * FROM flights WHERE route_id = ?').get(routeId) as FlightRow | undefined;
}

export function setFlightPhase(db: Db, routeId: string, phase: FlightRow['phase']): void {
  db.prepare('UPDATE flights SET phase = ? WHERE route_id = ?').run(phase, routeId);
}

export function deleteFlight(db: Db, routeId: string): void {
  db.prepare('DELETE FROM flights WHERE route_id = ?').run(routeId);
}

export function listFlights(db: Db): FlightRow[] {
  return db.prepare('SELECT * FROM flights').all() as FlightRow[];
}

export function addPassenger(db: Db, routeId: string, userId: string): void {
  db.prepare(
    'INSERT INTO flight_passengers (route_id, user_id) VALUES (?, ?) ON CONFLICT(route_id, user_id) DO NOTHING',
  ).run(routeId, userId);
}

export function removePassenger(db: Db, routeId: string, userId: string): void {
  db.prepare('DELETE FROM flight_passengers WHERE route_id = ? AND user_id = ?').run(routeId, userId);
}

export function listPassengers(db: Db, routeId: string): string[] {
  return db
    .prepare('SELECT user_id FROM flight_passengers WHERE route_id = ?')
    .all(routeId)
    .map((r) => (r as { user_id: string }).user_id);
}

export function clearPassengers(db: Db, routeId: string): void {
  db.prepare('DELETE FROM flight_passengers WHERE route_id = ?').run(routeId);
}

export function findPassengerRoute(db: Db, userId: string): string | null {
  const row = db.prepare('SELECT route_id FROM flight_passengers WHERE user_id = ?').get(userId) as
    | { route_id: string }
    | undefined;
  return row?.route_id ?? null;
}
