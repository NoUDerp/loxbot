import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { listRecipeItems, removeRecipeItems, setRecipeItem } from './recipeItems.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('recipeItems repo', () => {
  it('sets and lists a recipe lines (inputs and outputs)', () => {
    const db = freshDb();
    setRecipeItem(db, 'sword', 'input', 'ore', 3);
    setRecipeItem(db, 'sword', 'input', 'wood', 1);
    setRecipeItem(db, 'sword', 'output', 'sword', 1);
    const lines = listRecipeItems(db, 'sword');
    expect(lines).toHaveLength(3);
    expect(lines.filter((l) => l.role === 'input').map((l) => l.item_id).sort()).toEqual(['ore', 'wood']);
  });
  it('upserts qty on the same (recipe, role, item)', () => {
    const db = freshDb();
    setRecipeItem(db, 'sword', 'input', 'ore', 3);
    setRecipeItem(db, 'sword', 'input', 'ore', 5);
    const inputs = listRecipeItems(db, 'sword').filter((l) => l.role === 'input');
    expect(inputs).toHaveLength(1);
    expect(inputs[0].qty).toBe(5);
  });
  it('removes all lines for a recipe', () => {
    const db = freshDb();
    setRecipeItem(db, 'sword', 'input', 'ore', 3);
    setRecipeItem(db, 'sword', 'output', 'sword', 1);
    removeRecipeItems(db, 'sword');
    expect(listRecipeItems(db, 'sword')).toHaveLength(0);
  });
});
