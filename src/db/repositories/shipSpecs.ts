import type { Db, ShipSpecRow } from '../../types.js';

/** Without a hold, a ship type keeps the one it has; a new one's takes 10,000 kg. */
export function setShipSpec(db: Db, row: Omit<ShipSpecRow, 'hold_g'> & { hold_g?: number }): void {
  db.prepare(
    `INSERT INTO ship_specs (item_id, fuel_multiplier, speed_multiplier, hold_g)
     VALUES (@item_id, @fuel_multiplier, @speed_multiplier, COALESCE(@hold_g, 10000000))
     ON CONFLICT(item_id) DO UPDATE SET
       fuel_multiplier = excluded.fuel_multiplier, speed_multiplier = excluded.speed_multiplier,
       hold_g = COALESCE(@hold_g, hold_g)`,
  ).run({ ...row, hold_g: row.hold_g ?? null });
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
