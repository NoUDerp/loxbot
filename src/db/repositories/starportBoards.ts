import type { Db } from '../../types.js';

/** A starport's departures board: its message, and what it last showed (text plus button state). */
export interface StarportBoardRow {
  route_id: string;
  message_id: string;
  content: string;
}

export function getStarportBoard(db: Db, routeId: string): StarportBoardRow | undefined {
  return db.prepare('SELECT * FROM starport_boards WHERE route_id = ?').get(routeId) as StarportBoardRow | undefined;
}

export function saveStarportBoard(db: Db, row: StarportBoardRow): void {
  db.prepare(
    `INSERT INTO starport_boards (route_id, message_id, content) VALUES (@route_id, @message_id, @content)
     ON CONFLICT(route_id) DO UPDATE SET message_id = excluded.message_id, content = excluded.content`,
  ).run(row);
}

export function deleteStarportBoard(db: Db, routeId: string): void {
  db.prepare('DELETE FROM starport_boards WHERE route_id = ?').run(routeId);
}
