import type { Db, WantedRow } from '../../types.js';

export function getWanted(db: Db, userId: string): WantedRow | undefined {
  return db.prepare('SELECT * FROM wanted WHERE user_id = ?').get(userId) as WantedRow | undefined;
}

export function upsertWanted(db: Db, row: WantedRow): void {
  db.prepare(
    `INSERT INTO wanted (user_id, crime, finable, fine, victim_id, wanted_until, since)
     VALUES (@user_id, @crime, @finable, @fine, @victim_id, @wanted_until, @since)
     ON CONFLICT(user_id) DO UPDATE SET
       crime = excluded.crime, finable = excluded.finable, fine = excluded.fine,
       victim_id = excluded.victim_id, wanted_until = excluded.wanted_until, since = excluded.since`,
  ).run(row);
}

export function deleteWanted(db: Db, userId: string): void {
  db.prepare('DELETE FROM wanted WHERE user_id = ?').run(userId);
}

export function listWanted(db: Db, now: number): WantedRow[] {
  return db.prepare('SELECT * FROM wanted WHERE wanted_until > ? ORDER BY since').all(now) as WantedRow[];
}

export function listExpiredWanted(db: Db, now: number): WantedRow[] {
  return db.prepare('SELECT * FROM wanted WHERE wanted_until <= ?').all(now) as WantedRow[];
}

export function recordAccusation(db: Db, accuserId: string, targetId: string, at: number): void {
  db.prepare('INSERT INTO accusations (accuser_id, target_id, at) VALUES (?, ?, ?)').run(accuserId, targetId, at);
}

export function lastAccusedAt(db: Db, accuserId: string): number | undefined {
  const r = db.prepare('SELECT MAX(at) AS last FROM accusations WHERE accuser_id = ?').get(accuserId) as { last: number | null };
  return r.last ?? undefined;
}
