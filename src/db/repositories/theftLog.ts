import type { Db, TheftLogRow } from '../../types.js';

export function insertTheftAttempt(
  db: Db,
  row: { thief_id: string; victim_id: string; location_id: string; caught: 0 | 1; at: number },
): void {
  db.prepare(
    `INSERT INTO theft_log (thief_id, victim_id, location_id, caught, at)
     VALUES (@thief_id, @victim_id, @location_id, @caught, @at)`,
  ).run(row);
}

export function lastStealAt(db: Db, thiefId: string): number | undefined {
  const row = db.prepare('SELECT MAX(at) AS last FROM theft_log WHERE thief_id = ?').get(thiefId) as { last: number | null };
  return row.last ?? undefined;
}

export function listRecentCaught(db: Db, since: number): TheftLogRow[] {
  return db.prepare('SELECT * FROM theft_log WHERE caught = 1 AND at >= ? ORDER BY at').all(since) as TheftLogRow[];
}
