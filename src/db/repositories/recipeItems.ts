import type { Db, RecipeItemRow } from '../../types.js';

export function setRecipeItem(db: Db, recipeId: string, role: string, itemId: string, qty: number): void {
  db.prepare(
    `INSERT INTO recipe_items (recipe_id, role, item_id, qty)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(recipe_id, role, item_id) DO UPDATE SET qty = excluded.qty`,
  ).run(recipeId, role, itemId, qty);
}

export function listRecipeItems(db: Db, recipeId: string): RecipeItemRow[] {
  return db.prepare('SELECT * FROM recipe_items WHERE recipe_id = ?').all(recipeId) as RecipeItemRow[];
}

export function removeRecipeItems(db: Db, recipeId: string): void {
  db.prepare('DELETE FROM recipe_items WHERE recipe_id = ?').run(recipeId);
}
