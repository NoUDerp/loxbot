import type { CorpseRow, Db } from '../../types.js';

export function createCorpse(db: Db, row: { location_id: string; owner_id: string; died_at: number }): number {
  const info = db
    .prepare('INSERT INTO corpses (location_id, owner_id, died_at) VALUES (?, ?, ?)')
    .run(row.location_id, row.owner_id, row.died_at);
  return Number(info.lastInsertRowid);
}

export function getCorpse(db: Db, id: number): CorpseRow | undefined {
  return db.prepare('SELECT * FROM corpses WHERE id = ?').get(id) as CorpseRow | undefined;
}

export function listCorpsesAt(db: Db, locationId: string): CorpseRow[] {
  return db.prepare('SELECT * FROM corpses WHERE location_id = ? ORDER BY died_at').all(locationId) as CorpseRow[];
}

export function deleteCorpse(db: Db, id: number): void {
  db.prepare('DELETE FROM corpses WHERE id = ?').run(id);
}
