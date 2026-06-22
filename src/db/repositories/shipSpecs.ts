import type { Db, ShipSpecRow } from '../../types.js';

export function setShipSpec(db: Db, row: ShipSpecRow): void {
  db.prepare(
    `INSERT INTO ship_specs (item_id, fuel_multiplier, speed_multiplier)
     VALUES (@item_id, @fuel_multiplier, @speed_multiplier)
     ON CONFLICT(item_id) DO UPDATE SET
       fuel_multiplier = excluded.fuel_multiplier, speed_multiplier = excluded.speed_multiplier`,
  ).run(row);
}

export function getShipSpec(db: Db, itemId: string): ShipSpecRow | undefined {
  return db.prepare('SELECT * FROM ship_specs WHERE item_id = ?').get(itemId) as ShipSpecRow | undefined;
}

export function listShipSpecs(db: Db): ShipSpecRow[] {
  return db.prepare('SELECT * FROM ship_specs ORDER BY item_id').all() as ShipSpecRow[];
}

export function removeShipSpec(db: Db, itemId: string): void {
  db.prepare('DELETE FROM ship_specs WHERE item_id = ?').run(itemId);
}
