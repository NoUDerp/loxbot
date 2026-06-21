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
