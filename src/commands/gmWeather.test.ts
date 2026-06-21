import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listBiomeConditions } from '../db/repositories/biomes.js';
import { listConditions } from '../db/repositories/weatherConditions.js';
import { seedDefaultWeather } from './gm.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('seedDefaultWeather', () => {
  it('creates a starter catalog (conditions + at least one biome with conditions)', () => {
    const db = freshDb();
    seedDefaultWeather(db);
    expect(listConditions(db).length).toBeGreaterThanOrEqual(3);
    expect(listBiomeConditions(db, 'temperate').length).toBeGreaterThanOrEqual(2);
  });
  it('is idempotent', () => {
    const db = freshDb();
    seedDefaultWeather(db);
    const before = listConditions(db).length;
    seedDefaultWeather(db);
    expect(listConditions(db).length).toBe(before);
  });
});
