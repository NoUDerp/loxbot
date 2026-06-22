import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getBiomeResource, listBiomeResources, removeBiomeResource, setBiomeResource } from './biomeResources.js';
import type { BiomeResourceRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const wood: BiomeResourceRow = { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 };
const iron: BiomeResourceRow = { biome: 'asteroid', item_id: 'iron', method: 'mine', max_amount: 50, regen_rate: 0.5, extraction_rate: 5, session_seconds: 900 };

describe('biomeResources repo', () => {
  it('sets, reads, and lists by biome', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    setBiomeResource(db, iron);
    expect(getBiomeResource(db, 'forest', 'wood')).toMatchObject({ method: 'gather', max_amount: 100, extraction_rate: 10 });
    expect(listBiomeResources(db, 'forest')).toHaveLength(1);
    expect(listBiomeResources(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    setBiomeResource(db, { ...wood, extraction_rate: 20 });
    expect(getBiomeResource(db, 'forest', 'wood')?.extraction_rate).toBe(20);
    expect(listBiomeResources(db, 'forest')).toHaveLength(1);
  });
  it('removes a resource', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    removeBiomeResource(db, 'forest', 'wood');
    expect(getBiomeResource(db, 'forest', 'wood')).toBeUndefined();
  });
});
