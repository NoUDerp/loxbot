import type { Db, EncounterLootRow } from '../../types.js';

export function setEncounterLoot(db: Db, encounterId: string, itemId: string, dropChance: number, qty: number): void {
  db.prepare(
    `INSERT INTO encounter_loot (encounter_id, item_id, drop_chance, qty)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(encounter_id, item_id) DO UPDATE SET drop_chance = excluded.drop_chance, qty = excluded.qty`,
  ).run(encounterId, itemId, dropChance, qty);
}

export function listEncounterLoot(db: Db, encounterId: string): EncounterLootRow[] {
  return db.prepare('SELECT * FROM encounter_loot WHERE encounter_id = ? ORDER BY item_id').all(encounterId) as EncounterLootRow[];
}

export function removeEncounterLoot(db: Db, encounterId: string): void {
  db.prepare('DELETE FROM encounter_loot WHERE encounter_id = ?').run(encounterId);
}
