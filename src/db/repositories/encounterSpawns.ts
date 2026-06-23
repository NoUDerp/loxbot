import type { Db, EncounterSpawnRow } from '../../types.js';

export function getSpawn(db: Db, locationId: string, encounterId: string): EncounterSpawnRow | undefined {
  return db.prepare('SELECT * FROM encounter_spawns WHERE location_id = ? AND encounter_id = ?').get(locationId, encounterId) as EncounterSpawnRow | undefined;
}

export function upsertSpawn(db: Db, locationId: string, encounterId: string, count: number, lastUpdateAt: number): void {
  db.prepare(
    `INSERT INTO encounter_spawns (location_id, encounter_id, count, last_update_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(location_id, encounter_id) DO UPDATE SET count = excluded.count, last_update_at = excluded.last_update_at`,
  ).run(locationId, encounterId, count, lastUpdateAt);
}
