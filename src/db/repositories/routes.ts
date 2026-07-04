import { canonicalPair } from '../../lib/ids.js';
import type { Db, RouteRow } from '../../types.js';

export function getRoute(db: Db, x: string, y: string): RouteRow | undefined {
  const [a, b] = canonicalPair(x, y);
  return db
    .prepare('SELECT * FROM routes WHERE a_id = ? AND b_id = ?')
    .get(a, b) as RouteRow | undefined;
}

export function setRouteState(
  db: Db,
  x: string,
  y: string,
  state: 'open' | 'cut',
): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(a_id, b_id) DO UPDATE SET state = excluded.state`,
  ).run(a, b, state);
}

export function setRouteDuration(
  db: Db,
  x: string,
  y: string,
  seconds: number,
): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override)
     VALUES (?, ?, 'open', ?)
     ON CONFLICT(a_id, b_id) DO UPDATE SET duration_override = excluded.duration_override`,
  ).run(a, b, seconds);
}

export function listRoutesFor(db: Db, id: string): RouteRow[] {
  return db
    .prepare('SELECT * FROM routes WHERE a_id = ? OR b_id = ?')
    .all(id, id) as RouteRow[];
}

export function upsertEdge(
  db: Db,
  x: string,
  y: string,
  opts: { methods?: string; walkSeconds?: number | null; vehicleSeconds?: number | null; vehicleFare?: number | null } = {},
): void {
  const [a, b] = canonicalPair(x, y);
  const methods = opts.methods ?? 'walk';
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override, methods, walk_seconds, vehicle_seconds, vehicle_fare)
     VALUES (?, ?, 'open', NULL, ?, ?, ?, ?)
     ON CONFLICT(a_id, b_id) DO UPDATE SET
       state = 'open',
       methods = excluded.methods,
       walk_seconds = excluded.walk_seconds,
       vehicle_seconds = excluded.vehicle_seconds,
       vehicle_fare = excluded.vehicle_fare`,
  ).run(a, b, methods, opts.walkSeconds ?? null, opts.vehicleSeconds ?? null, opts.vehicleFare ?? null);
}

export function deleteEdge(db: Db, x: string, y: string): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare('DELETE FROM routes WHERE a_id = ? AND b_id = ?').run(a, b);
}

export function listAllRoutes(db: Db): RouteRow[] {
  return db.prepare('SELECT * FROM routes').all() as RouteRow[];
}

/** Whether an edge permits a method. With no edge, only 'walk' is implied. */
export function edgeAllows(edge: RouteRow | undefined, method: string): boolean {
  const methods = (edge?.methods ?? 'walk').split(',');
  return methods.includes(method);
}
