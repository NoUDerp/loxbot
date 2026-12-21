import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { setRecipe } from '../db/repositories/recipes.js';
import { setRecipeItem } from '../db/repositories/recipeItems.js';
import { craft } from './crafting.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forge', name: 'Forge', now: 0 });
  setLocationBiome(db, 'loc1', 'foundry');
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1 });
  defineItem(db, { id: 'plank', name: 'Plank', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 31_000 });
  // sword: 3 ore + 1 wood -> 1 unique sword (foundry)
  setRecipe(db, { id: 'sword', name: 'Iron Sword', required_biome: 'foundry' });
  setRecipeItem(db, 'sword', 'input', 'ore', 3);
  setRecipeItem(db, 'sword', 'input', 'wood', 1);
  setRecipeItem(db, 'sword', 'output', 'sword', 1);
  // planks: 1 wood -> 10 plank (310 kg, over the 300 kg limit) — anywhere
  setRecipe(db, { id: 'planks', name: 'Planks', required_biome: null });
  setRecipeItem(db, 'planks', 'input', 'wood', 1);
  setRecipeItem(db, 'planks', 'output', 'plank', 10);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('craft', () => {
  it('consumes all inputs and produces outputs (fungible + unique with history)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0);
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 1, 0);
    expect(craft(db, 'u1', 'sword', 7).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    expect(getStack(db, 'player', 'u1', 'wood')).toBeUndefined();
    const swords = listInstances(db, 'player', 'u1').filter((i) => i.item_id === 'sword');
    expect(swords).toHaveLength(1);
    expect(JSON.parse(swords[0].history)).toEqual([{ event: 'created', at: 7 }]);
  });
  it('rejects and consumes nothing when an input is missing', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0); // no wood
    expect(craft(db, 'u1', 'sword', 7).ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3); // unchanged
  });
  it('rejects at the wrong biome', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0);
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 1, 0);
    setLocationBiome(db, 'loc1', 'forest');
    expect(craft(db, 'u1', 'sword', 7).ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3); // unchanged
  });
  it('rejects when in transit (no location)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 1, 0);
    setPlayerLocation(db, 'u1', null);
    expect(craft(db, 'u1', 'planks', 7).ok).toBe(false);
  });
  it('rejects an unknown recipe', () => {
    const db = world();
    expect(craft(db, 'u1', 'nope', 7).ok).toBe(false);
  });
  it('rolls back (consumes nothing) when what it makes is too heavy', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 1, 0);
    // 310 kg of planks, less the 1 kg of wood they're made from.
    expect(craft(db, 'u1', 'planks', 7)).toEqual({ ok: false, reason: 'That would add 309 kg, and you have room for 299 kg.' });
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(1); // input NOT consumed
    expect(getStack(db, 'player', 'u1', 'plank')).toBeUndefined();
  });
  it('counts what it uses up as gone: a full pack can still make something no heavier', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'wood', 1, 0);
    defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 310_000 });
    expect(craft(db, 'u1', 'planks', 7).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'plank')?.quantity).toBe(10);
  });
  it('consumes a unique item as an input and produces the output', () => {
    const db = world();
    // Define a unique input item and a recipe that uses it
    defineItem(db, { id: 'gem', name: 'Gem', description: '', rarity: 'rare', value: 100, kind: 'material', is_unique: 1 });
    defineItem(db, { id: 'ring', name: 'Ring', description: '', rarity: 'rare', value: 200, kind: 'gear', is_unique: 1 });
    setRecipe(db, { id: 'ring', name: 'Ring', required_biome: null });
    setRecipeItem(db, 'ring', 'input', 'gem', 1);
    setRecipeItem(db, 'ring', 'output', 'ring', 1);
    // Give the player one unique gem instance
    giveItem(db, { type: 'player', id: 'u1' }, 'gem', 1, 0);
    const gemsBefore = listInstances(db, 'player', 'u1').filter((i) => i.item_id === 'gem');
    expect(gemsBefore).toHaveLength(1);
    // Craft the ring
    expect(craft(db, 'u1', 'ring', 10).ok).toBe(true);
    // Unique gem instance should be consumed (gone)
    const gemsAfter = listInstances(db, 'player', 'u1').filter((i) => i.item_id === 'gem');
    expect(gemsAfter).toHaveLength(0);
    // Ring should be produced
    const rings = listInstances(db, 'player', 'u1').filter((i) => i.item_id === 'ring');
    expect(rings).toHaveLength(1);
    expect(JSON.parse(rings[0].history)).toEqual([{ event: 'created', at: 10 }]);
  });
});
