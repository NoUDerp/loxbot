import type { Db, TransitRow } from '../../types.js';

export function createTransit(db: Db, row: TransitRow): void {
  db.prepare(
    `INSERT INTO transits (user_id, from_id, to_id, method, depart_at, arrive_at)
     VALUES (@user_id, @from_id, @to_id, @method, @depart_at, @arrive_at)
     ON CONFLICT(user_id) DO UPDATE SET
       from_id = excluded.from_id, to_id = excluded.to_id,
       method = excluded.method, depart_at = excluded.depart_at,
       arrive_at = excluded.arrive_at`,
  ).run(row);
}

export function getTransit(db: Db, userId: string): TransitRow | undefined {
  return db.prepare('SELECT * FROM transits WHERE user_id = ?').get(userId) as
    | TransitRow
    | undefined;
}

export function deleteTransit(db: Db, userId: string): void {
  db.prepare('DELETE FROM transits WHERE user_id = ?').run(userId);
}

export function listTransits(db: Db): TransitRow[] {
  return db.prepare('SELECT * FROM transits').all() as TransitRow[];
}
