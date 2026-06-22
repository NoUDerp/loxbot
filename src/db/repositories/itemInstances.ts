import type { Db, InstanceRow } from '../../types.js';

export function createInstance(db: Db, itemId: string, holderType: string, holderId: string, history: string): number {
  const info = db
    .prepare('INSERT INTO item_instances (item_id, holder_type, holder_id, history) VALUES (?, ?, ?, ?)')
    .run(itemId, holderType, holderId, history);
  return Number(info.lastInsertRowid);
}

export function getInstance(db: Db, instanceId: number): InstanceRow | undefined {
  return db.prepare('SELECT * FROM item_instances WHERE instance_id = ?').get(instanceId) as InstanceRow | undefined;
}

export function listInstances(db: Db, holderType: string, holderId: string): InstanceRow[] {
  return db
    .prepare('SELECT * FROM item_instances WHERE holder_type = ? AND holder_id = ?')
    .all(holderType, holderId) as InstanceRow[];
}

export function moveInstance(db: Db, instanceId: number, holderType: string, holderId: string): void {
  db.prepare('UPDATE item_instances SET holder_type = ?, holder_id = ? WHERE instance_id = ?').run(holderType, holderId, instanceId);
}

export function setInstanceHistory(db: Db, instanceId: number, history: string): void {
  db.prepare('UPDATE item_instances SET history = ? WHERE instance_id = ?').run(history, instanceId);
}

export function deleteInstance(db: Db, instanceId: number): void {
  db.prepare('DELETE FROM item_instances WHERE instance_id = ?').run(instanceId);
}
