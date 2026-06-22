import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { setRecipe, getRecipe } from '../db/repositories/recipes.js';
import { setRecipeItem } from '../db/repositories/recipeItems.js';
import { availableRecipes, missingInputs, recipeValidHere } from './crafting.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forge', name: 'Forge', now: 0 });
  setLocationBiome(db, 'loc1', 'foundry');
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  setRecipe(db, { id: 'sword', name: 'Iron Sword', required_biome: 'foundry' });
  setRecipeItem(db, 'sword', 'input', 'ore', 3);
  setRecipeItem(db, 'sword', 'output', 'sword', 1);
  setRecipe(db, { id: 'rope', name: 'Rope', required_biome: null });
  setRecipeItem(db, 'rope', 'input', 'ore', 1);
  setRecipeItem(db, 'rope', 'output', 'ore', 2); // silly but fine for tests
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('recipeValidHere', () => {
  it('allows null-biome recipes anywhere and gated recipes only at the biome', () => {
    const db = world();
    expect(recipeValidHere(db, 'u1', getRecipe(db, 'rope')!)).toBe(true);   // null biome
    expect(recipeValidHere(db, 'u1', getRecipe(db, 'sword')!)).toBe(true);  // at foundry
    setLocationBiome(db, 'loc1', 'forest');
    expect(recipeValidHere(db, 'u1', getRecipe(db, 'sword')!)).toBe(false); // wrong biome
    expect(recipeValidHere(db, 'u1', getRecipe(db, 'rope')!)).toBe(true);
  });
  it('is false when the player is in transit (no location)', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(recipeValidHere(db, 'u1', getRecipe(db, 'rope')!)).toBe(false);
  });
});

describe('missingInputs', () => {
  it('returns shortfalls and empty when affordable', () => {
    const db = world();
    expect(missingInputs(db, 'u1', 'sword')).toEqual([{ itemId: 'ore', need: 3, have: 0 }]);
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0);
    expect(missingInputs(db, 'u1', 'sword')).toEqual([]);
  });
});

describe('availableRecipes', () => {
  it('lists recipes valid at the location (biome filter)', () => {
    const db = world();
    expect(availableRecipes(db, 'u1').map((r) => r.id).sort()).toEqual(['rope', 'sword']);
    setLocationBiome(db, 'loc1', 'forest');
    expect(availableRecipes(db, 'u1').map((r) => r.id)).toEqual(['rope']); // sword gated to foundry
  });
});
