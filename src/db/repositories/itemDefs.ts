import type { Db, ItemDefRow } from '../../types.js';

/** Without a weight, an item keeps the one it has; a new one weighs 1 kg. */
export function defineItem(db: Db, row: Omit<ItemDefRow, 'weight_g' | 'max_stack'> & { weight_g?: number; max_stack?: number }): void {
  db.prepare(
    `INSERT INTO item_defs (id, name, description, rarity, value, kind, is_unique, max_stack, weight_g)
     VALUES (@id, @name, @description, @rarity, @value, @kind, @is_unique, @max_stack, COALESCE(@weight_g, 1000))
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, description = excluded.description, rarity = excluded.rarity,
       value = excluded.value, kind = excluded.kind, is_unique = excluded.is_unique,
       max_stack = excluded.max_stack, weight_g = COALESCE(@weight_g, weight_g)`,
  ).run({ max_stack: 0, ...row, weight_g: row.weight_g ?? null });
}

export function getItemDef(db: Db, id: string): ItemDefRow | undefined {
  return db.prepare('SELECT * FROM item_defs WHERE id = ?').get(id) as ItemDefRow | undefined;
}

export function listItemDefs(db: Db): ItemDefRow[] {
  return db.prepare('SELECT * FROM item_defs ORDER BY id').all() as ItemDefRow[];
}

export function removeItemDef(db: Db, id: string): void {
  db.prepare('DELETE FROM item_defs WHERE id = ?').run(id);
}
