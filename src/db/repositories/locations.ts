import type { Db, LocationRow } from '../../types.js';

export function upsertLocation(
  db: Db,
  loc: { id: string; planet: string; place: string; name: string; now: number },
): void {
  db.prepare(
    `INSERT INTO locations (id, planet, place, name, state, created_at)
     VALUES (@id, @planet, @place, @name, 'active', @now)
     ON CONFLICT(id) DO UPDATE SET
       planet = excluded.planet, place = excluded.place,
       name = excluded.name, state = 'active'`,
  ).run(loc);
}

export function getLocation(db: Db, id: string): LocationRow | undefined {
  return db.prepare('SELECT * FROM locations WHERE id = ?').get(id) as
    | LocationRow
    | undefined;
}

export function listActiveLocations(db: Db): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active'")
    .all() as LocationRow[];
}

export function listActiveLocationsByPlanet(db: Db, planet: string): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active' AND planet = ?")
    .all(planet) as LocationRow[];
}

export function retireLocation(db: Db, id: string): void {
  db.prepare("UPDATE locations SET state = 'retired' WHERE id = ?").run(id);
}

export function restoreLocation(db: Db, id: string): void {
  db.prepare("UPDATE locations SET state = 'active' WHERE id = ?").run(id);
}

export function renameLocation(
  db: Db,
  id: string,
  fields: { planet: string; place: string; name: string },
): void {
  db.prepare(
    'UPDATE locations SET planet = @planet, place = @place, name = @name WHERE id = @id',
  ).run({ id, ...fields });
}

export function setLocationBiome(db: Db, id: string, biome: string | null): void {
  db.prepare('UPDATE locations SET biome = ? WHERE id = ?').run(biome, id);
}

export function listActiveLocationsWithBiome(db: Db): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active' AND biome IS NOT NULL")
    .all() as LocationRow[];
}
