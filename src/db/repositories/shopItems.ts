import type { Db, ShopItemRow } from '../../types.js';

export function getShopItem(db: Db, locationId: string, itemId: string): ShopItemRow | undefined {
  return db.prepare('SELECT * FROM shop_items WHERE location_id = ? AND item_id = ?').get(locationId, itemId) as ShopItemRow | undefined;
}

export function listShopItems(db: Db, locationId: string): ShopItemRow[] {
  return db.prepare('SELECT * FROM shop_items WHERE location_id = ? ORDER BY item_id').all(locationId) as ShopItemRow[];
}

export function upsertShopItem(db: Db, row: ShopItemRow): void {
  db.prepare(
    `INSERT INTO shop_items (location_id, item_id, buy_price, sell_price, stock, max_stock, restock_rate, last_update_at)
     VALUES (@location_id, @item_id, @buy_price, @sell_price, @stock, @max_stock, @restock_rate, @last_update_at)
     ON CONFLICT(location_id, item_id) DO UPDATE SET
       buy_price = excluded.buy_price, sell_price = excluded.sell_price, stock = excluded.stock,
       max_stock = excluded.max_stock, restock_rate = excluded.restock_rate, last_update_at = excluded.last_update_at`,
  ).run(row);
}

export function setShopStock(db: Db, locationId: string, itemId: string, stock: number, lastUpdateAt: number): void {
  db.prepare('UPDATE shop_items SET stock = ?, last_update_at = ? WHERE location_id = ? AND item_id = ?').run(stock, lastUpdateAt, locationId, itemId);
}

export function removeShopItem(db: Db, locationId: string, itemId: string): void {
  db.prepare('DELETE FROM shop_items WHERE location_id = ? AND item_id = ?').run(locationId, itemId);
}
