import type { Db } from '../../types.js';

export interface PresenceRow {
  location_id: string;
  message_id: string | null;
  roster: string;
}

export function getPresence(db: Db, locationId: string): PresenceRow | undefined {
  return db.prepare('SELECT * FROM presence WHERE location_id = ?').get(locationId) as
    | PresenceRow
    | undefined;
}

export function upsertPresence(
  db: Db,
  locationId: string,
  messageId: string | null,
  roster: string,
): void {
  db.prepare(
    `INSERT INTO presence (location_id, message_id, roster)
     VALUES (@location_id, @message_id, @roster)
     ON CONFLICT(location_id) DO UPDATE SET
       message_id = excluded.message_id, roster = excluded.roster`,
  ).run({ location_id: locationId, message_id: messageId, roster });
}
