import type { Db, StackRow } from '../../types.js';

export function getStack(db: Db, holderType: string, holderId: string, itemId: string): StackRow | undefined {
  return db
    .prepare('SELECT * FROM inventory_stacks WHERE holder_type = ? AND holder_id = ? AND item_id = ?')
    .get(holderType, holderId, itemId) as StackRow | undefined;
}

export function listStacks(db: Db, holderType: string, holderId: string): StackRow[] {
  return db
    .prepare('SELECT * FROM inventory_stacks WHERE holder_type = ? AND holder_id = ?')
    .all(holderType, holderId) as StackRow[];
}

export function setStackQuantity(db: Db, holderType: string, holderId: string, itemId: string, quantity: number): void {
  if (quantity <= 0) {
    db.prepare('DELETE FROM inventory_stacks WHERE holder_type = ? AND holder_id = ? AND item_id = ?').run(holderType, holderId, itemId);
    return;
  }
  db.prepare(
    `INSERT INTO inventory_stacks (holder_type, holder_id, item_id, quantity)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(holder_type, holder_id, item_id) DO UPDATE SET quantity = excluded.quantity`,
  ).run(holderType, holderId, itemId, quantity);
}
