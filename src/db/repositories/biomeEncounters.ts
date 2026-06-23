import type { BiomeEncounterRow, Db } from '../../types.js';

export function setBiomeEncounter(db: Db, row: BiomeEncounterRow): void {
  db.prepare(
    `INSERT INTO biome_encounters (id, biome, name, kind, success_chance, death_chance, max_spawns, regen_rate)
     VALUES (@id, @biome, @name, @kind, @success_chance, @death_chance, @max_spawns, @regen_rate)
     ON CONFLICT(id) DO UPDATE SET
       biome = excluded.biome, name = excluded.name, kind = excluded.kind,
       success_chance = excluded.success_chance, death_chance = excluded.death_chance,
       max_spawns = excluded.max_spawns, regen_rate = excluded.regen_rate`,
  ).run(row);
}

export function getBiomeEncounter(db: Db, id: string): BiomeEncounterRow | undefined {
  return db.prepare('SELECT * FROM biome_encounters WHERE id = ?').get(id) as BiomeEncounterRow | undefined;
}

export function listBiomeEncounters(db: Db, biome?: string): BiomeEncounterRow[] {
  if (biome === undefined) return db.prepare('SELECT * FROM biome_encounters ORDER BY id').all() as BiomeEncounterRow[];
  return db.prepare('SELECT * FROM biome_encounters WHERE biome = ? ORDER BY id').all(biome) as BiomeEncounterRow[];
}

export function removeBiomeEncounter(db: Db, id: string): void {
  db.prepare('DELETE FROM biome_encounters WHERE id = ?').run(id);
}
