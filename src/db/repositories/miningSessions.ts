import type { Db, MiningSessionRow } from '../../types.js';

export function getSession(db: Db, playerId: string): MiningSessionRow | undefined {
  return db.prepare('SELECT * FROM mining_sessions WHERE player_id = ?').get(playerId) as MiningSessionRow | undefined;
}

export function insertSession(db: Db, row: MiningSessionRow): void {
  db.prepare(
    `INSERT INTO mining_sessions (player_id, location_id, item_id, method, started_at, ends_at, accrued)
     VALUES (@player_id, @location_id, @item_id, @method, @started_at, @ends_at, @accrued)`,
  ).run(row);
}

export function setSessionAccrued(db: Db, playerId: string, accrued: number): void {
  db.prepare('UPDATE mining_sessions SET accrued = ? WHERE player_id = ?').run(accrued, playerId);
}

export function deleteSession(db: Db, playerId: string): void {
  db.prepare('DELETE FROM mining_sessions WHERE player_id = ?').run(playerId);
}

export function listSessions(db: Db): MiningSessionRow[] {
  return db.prepare('SELECT * FROM mining_sessions').all() as MiningSessionRow[];
}

export function listSessionsAtNode(db: Db, locationId: string, itemId: string): MiningSessionRow[] {
  return db.prepare('SELECT * FROM mining_sessions WHERE location_id = ? AND item_id = ?').all(locationId, itemId) as MiningSessionRow[];
}
