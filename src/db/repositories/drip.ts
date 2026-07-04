import type { Db, PlayerDripRow } from '../../types.js';

export function getDripRow(db: Db, userId: string): PlayerDripRow {
  const row = db.prepare('SELECT * FROM player_drip WHERE user_id = ?').get(userId) as PlayerDripRow | undefined;
  return row ?? { user_id: userId, window_start: 0, earned: 0 };
}

export function upsertDrip(db: Db, userId: string, windowStart: number, earned: number): void {
  db.prepare(
    `INSERT INTO player_drip (user_id, window_start, earned) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET window_start = excluded.window_start, earned = excluded.earned`,
  ).run(userId, windowStart, earned);
}
