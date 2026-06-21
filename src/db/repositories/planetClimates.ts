import type { Db } from '../../types.js';

export function setPlanetClimate(db: Db, planet: string, biome: string): void {
  db.prepare(
    `INSERT INTO planet_climates (planet, default_biome) VALUES (?, ?)
     ON CONFLICT(planet) DO UPDATE SET default_biome = excluded.default_biome`,
  ).run(planet, biome);
}

export function getPlanetClimate(db: Db, planet: string): string | undefined {
  const row = db.prepare('SELECT default_biome FROM planet_climates WHERE planet = ?').get(planet) as
    | { default_biome: string }
    | undefined;
  return row?.default_biome;
}
