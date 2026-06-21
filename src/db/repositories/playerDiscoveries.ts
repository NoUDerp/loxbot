import type { Db } from '../../types.js';

export function addDiscovery(db: Db, userId: string, locationId: string, now: number): void {
  db.prepare(
    `INSERT INTO player_discoveries (user_id, location_id, discovered_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, location_id) DO NOTHING`,
  ).run(userId, locationId, now);
}

export function hasDiscovery(db: Db, userId: string, locationId: string): boolean {
  return (
    db.prepare('SELECT 1 FROM player_discoveries WHERE user_id = ? AND location_id = ?').get(userId, locationId) !==
    undefined
  );
}

export function listDiscoveries(db: Db, userId: string): string[] {
  return db
    .prepare('SELECT location_id FROM player_discoveries WHERE user_id = ?')
    .all(userId)
    .map((r) => (r as { location_id: string }).location_id);
}
