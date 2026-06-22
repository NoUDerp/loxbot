import type { Db, ResourceNodeRow } from '../../types.js';

export function getNode(db: Db, locationId: string, itemId: string): ResourceNodeRow | undefined {
  return db.prepare('SELECT * FROM resource_nodes WHERE location_id = ? AND item_id = ?').get(locationId, itemId) as ResourceNodeRow | undefined;
}

export function upsertNode(db: Db, locationId: string, itemId: string, amount: number, lastUpdateAt: number): void {
  db.prepare(
    `INSERT INTO resource_nodes (location_id, item_id, amount, last_update_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(location_id, item_id) DO UPDATE SET amount = excluded.amount, last_update_at = excluded.last_update_at`,
  ).run(locationId, itemId, amount, lastUpdateAt);
}
