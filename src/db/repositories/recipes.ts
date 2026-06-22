import type { Db, RecipeRow } from '../../types.js';

export function setRecipe(db: Db, row: RecipeRow): void {
  db.prepare(
    `INSERT INTO recipes (id, name, required_biome)
     VALUES (@id, @name, @required_biome)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, required_biome = excluded.required_biome`,
  ).run(row);
}

export function getRecipe(db: Db, id: string): RecipeRow | undefined {
  return db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as RecipeRow | undefined;
}

export function listRecipes(db: Db): RecipeRow[] {
  return db.prepare('SELECT * FROM recipes ORDER BY id').all() as RecipeRow[];
}

export function removeRecipe(db: Db, id: string): void {
  db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
}
