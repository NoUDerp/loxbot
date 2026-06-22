import type { Db, ItemDefRow } from '../../types.js';

export function defineItem(db: Db, row: ItemDefRow): void {
  db.prepare(
    `INSERT INTO item_defs (id, name, description, rarity, value, kind, is_unique, max_stack)
     VALUES (@id, @name, @description, @rarity, @value, @kind, @is_unique, @max_stack)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, description = excluded.description, rarity = excluded.rarity,
       value = excluded.value, kind = excluded.kind, is_unique = excluded.is_unique,
       max_stack = excluded.max_stack`,
  ).run(row);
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
