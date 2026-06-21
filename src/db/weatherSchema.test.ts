import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';

function cols(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name);
}

describe('weather schema', () => {
  it('creates weather tables and adds locations.biome', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: { name: string }) => r.name);
    for (const t of ['weather_conditions', 'biomes', 'biome_conditions', 'weather_transitions', 'planet_climates', 'location_weather']) {
      expect(tables).toContain(t);
    }
    expect(cols(db, 'locations')).toContain('biome');
  });

  it('is idempotent (biome column not added twice)', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(() => applySchema(db)).not.toThrow();
    expect(cols(db, 'locations').filter((c) => c === 'biome')).toHaveLength(1);
  });
});
