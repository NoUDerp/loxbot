import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getBiome, listBiomes, listBiomeConditions, listTransitionsFrom, removeBiome, removeBiomeCondition,
  setBiomeCondition, setTransition, upsertBiome,
} from './biomes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('biomes repo', () => {
  it('upserts a biome and lists its conditions with weights', () => {
    const db = freshDb();
    upsertBiome(db, 'desert', 'Hot and dry');
    setBiomeCondition(db, 'desert', 'clear', 5);
    setBiomeCondition(db, 'desert', 'sandstorm', 1);
    setBiomeCondition(db, 'desert', 'clear', 8); // upsert weight
    expect(getBiome(db, 'desert')).toMatchObject({ description: 'Hot and dry' });
    const conds = listBiomeConditions(db, 'desert').sort((a, b) => a.condition.localeCompare(b.condition));
    expect(conds).toEqual([
      { biome: 'desert', condition: 'clear', base_weight: 8 },
      { biome: 'desert', condition: 'sandstorm', base_weight: 1 },
    ]);
  });

  it('removes a biome condition', () => {
    const db = freshDb();
    setBiomeCondition(db, 'desert', 'clear', 5);
    removeBiomeCondition(db, 'desert', 'clear');
    expect(listBiomeConditions(db, 'desert')).toHaveLength(0);
  });

  it('stores transitions and lists them per from-condition', () => {
    const db = freshDb();
    setTransition(db, 'desert', 'clear', 'sandstorm', 2);
    setTransition(db, 'desert', 'clear', 'clear', 5);
    setTransition(db, 'desert', 'sandstorm', 'clear', 3);
    setTransition(db, 'desert', 'clear', 'sandstorm', 9); // upsert weight
    const fromClear = listTransitionsFrom(db, 'desert', 'clear').sort((a, b) => a.to_condition.localeCompare(b.to_condition));
    expect(fromClear).toEqual([
      { biome: 'desert', from_condition: 'clear', to_condition: 'clear', weight: 5 },
      { biome: 'desert', from_condition: 'clear', to_condition: 'sandstorm', weight: 9 },
    ]);
  });

  it('lists biomes sorted by name', () => {
    const db = freshDb();
    upsertBiome(db, 'tundra', 'Cold');
    upsertBiome(db, 'desert', 'Hot');
    expect(listBiomes(db).map((b) => b.name)).toEqual(['desert', 'tundra']);
  });

  it('removes a biome', () => {
    const db = freshDb();
    upsertBiome(db, 'desert', 'Hot');
    removeBiome(db, 'desert');
    expect(getBiome(db, 'desert')).toBeUndefined();
  });
});
