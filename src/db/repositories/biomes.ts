import type { BiomeConditionRow, Db, TransitionRow } from '../../types.js';

export function upsertBiome(db: Db, name: string, description = ''): void {
  db.prepare(
    `INSERT INTO biomes (name, description) VALUES (?, ?)
     ON CONFLICT(name) DO UPDATE SET description = excluded.description`,
  ).run(name, description);
}

export function getBiome(db: Db, name: string): { name: string; description: string } | undefined {
  return db.prepare('SELECT * FROM biomes WHERE name = ?').get(name) as
    | { name: string; description: string }
    | undefined;
}

export function listBiomes(db: Db): { name: string; description: string }[] {
  return db.prepare('SELECT * FROM biomes ORDER BY name').all() as { name: string; description: string }[];
}

export function removeBiome(db: Db, name: string): void {
  db.prepare('DELETE FROM biomes WHERE name = ?').run(name);
}

export function setBiomeCondition(db: Db, biome: string, condition: string, baseWeight: number): void {
  db.prepare(
    `INSERT INTO biome_conditions (biome, condition, base_weight) VALUES (?, ?, ?)
     ON CONFLICT(biome, condition) DO UPDATE SET base_weight = excluded.base_weight`,
  ).run(biome, condition, baseWeight);
}

export function removeBiomeCondition(db: Db, biome: string, condition: string): void {
  db.prepare('DELETE FROM biome_conditions WHERE biome = ? AND condition = ?').run(biome, condition);
}

export function listBiomeConditions(db: Db, biome: string): BiomeConditionRow[] {
  return db.prepare('SELECT * FROM biome_conditions WHERE biome = ?').all(biome) as BiomeConditionRow[];
}

export function setTransition(db: Db, biome: string, from: string, to: string, weight: number): void {
  db.prepare(
    `INSERT INTO weather_transitions (biome, from_condition, to_condition, weight) VALUES (?, ?, ?, ?)
     ON CONFLICT(biome, from_condition, to_condition) DO UPDATE SET weight = excluded.weight`,
  ).run(biome, from, to, weight);
}

export function listTransitionsFrom(db: Db, biome: string, from: string): TransitionRow[] {
  return db
    .prepare('SELECT * FROM weather_transitions WHERE biome = ? AND from_condition = ?')
    .all(biome, from) as TransitionRow[];
}
