import type { Db, LocationWeatherRow } from '../../types.js';

export function setLocationWeather(db: Db, locationId: string, condition: string, since: number): void {
  db.prepare(
    `INSERT INTO location_weather (location_id, condition, since, pinned_message_id)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(location_id) DO UPDATE SET condition = excluded.condition, since = excluded.since`,
  ).run(locationId, condition, since);
}

export function getLocationWeather(db: Db, locationId: string): LocationWeatherRow | undefined {
  return db.prepare('SELECT * FROM location_weather WHERE location_id = ?').get(locationId) as
    | LocationWeatherRow
    | undefined;
}

export function setPinnedMessageId(db: Db, locationId: string, messageId: string): void {
  db.prepare('UPDATE location_weather SET pinned_message_id = ? WHERE location_id = ?').run(messageId, locationId);
}

export function listLocationWeather(db: Db): LocationWeatherRow[] {
  return db.prepare('SELECT * FROM location_weather').all() as LocationWeatherRow[];
}
