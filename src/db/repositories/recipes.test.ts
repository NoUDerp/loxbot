import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getRecipe, listRecipes, removeRecipe, setRecipe } from './recipes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('recipes repo', () => {
  it('sets, reads, and lists recipes', () => {
    const db = freshDb();
    setRecipe(db, { id: 'sword', name: 'Iron Sword', required_biome: 'foundry' });
    setRecipe(db, { id: 'rope', name: 'Rope', required_biome: null });
    expect(getRecipe(db, 'sword')).toMatchObject({ name: 'Iron Sword', required_biome: 'foundry' });
    expect(getRecipe(db, 'rope')?.required_biome).toBeNull();
    expect(listRecipes(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setRecipe(db, { id: 'sword', name: 'Iron Sword', required_biome: 'foundry' });
    setRecipe(db, { id: 'sword', name: 'Steel Sword', required_biome: null });
    expect(getRecipe(db, 'sword')).toMatchObject({ name: 'Steel Sword', required_biome: null });
    expect(listRecipes(db)).toHaveLength(1);
  });
  it('removes a recipe', () => {
    const db = freshDb();
    setRecipe(db, { id: 'sword', name: 'Iron Sword', required_biome: null });
    removeRecipe(db, 'sword');
    expect(getRecipe(db, 'sword')).toBeUndefined();
  });
});
