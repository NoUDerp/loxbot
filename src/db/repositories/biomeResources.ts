import type { BiomeResourceRow, Db } from '../../types.js';

export function setBiomeResource(db: Db, row: BiomeResourceRow): void {
  db.prepare(
    `INSERT INTO biome_resources (biome, item_id, method, max_amount, regen_rate, extraction_rate, session_seconds)
     VALUES (@biome, @item_id, @method, @max_amount, @regen_rate, @extraction_rate, @session_seconds)
     ON CONFLICT(biome, item_id) DO UPDATE SET
       method = excluded.method, max_amount = excluded.max_amount, regen_rate = excluded.regen_rate,
       extraction_rate = excluded.extraction_rate, session_seconds = excluded.session_seconds`,
  ).run(row);
}

export function getBiomeResource(db: Db, biome: string, itemId: string): BiomeResourceRow | undefined {
  return db.prepare('SELECT * FROM biome_resources WHERE biome = ? AND item_id = ?').get(biome, itemId) as BiomeResourceRow | undefined;
}

export function listBiomeResources(db: Db, biome?: string): BiomeResourceRow[] {
  if (biome === undefined) return db.prepare('SELECT * FROM biome_resources ORDER BY biome, item_id').all() as BiomeResourceRow[];
  return db.prepare('SELECT * FROM biome_resources WHERE biome = ? ORDER BY item_id').all(biome) as BiomeResourceRow[];
}

export function removeBiomeResource(db: Db, biome: string, itemId: string): void {
  db.prepare('DELETE FROM biome_resources WHERE biome = ? AND item_id = ?').run(biome, itemId);
}
