import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getShopItem, listShopItems, removeShopItem, setShopStock, upsertShopItem } from './shopItems.js';
import type { ShopItemRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
function row(over: Partial<ShopItemRow> = {}): ShopItemRow {
  return { location_id: 'loc1', item_id: 'ore', buy_price: null, sell_price: 5, stock: 20, max_stock: 50, restock_rate: 1, last_update_at: 0, ...over };
}

describe('shopItems repo', () => {
  it('upserts and reads, preserving null vs explicit prices', () => {
    const db = freshDb();
    upsertShopItem(db, row());
    upsertShopItem(db, row({ item_id: 'fuel', buy_price: 10, sell_price: 0 }));
    expect(getShopItem(db, 'loc1', 'ore')).toMatchObject({ buy_price: null, sell_price: 5, stock: 20 });
    expect(getShopItem(db, 'loc1', 'fuel')).toMatchObject({ buy_price: 10, sell_price: 0 });
    expect(listShopItems(db, 'loc1')).toHaveLength(2);
  });
  it('updates only stock + timestamp via setShopStock', () => {
    const db = freshDb();
    upsertShopItem(db, row());
    setShopStock(db, 'loc1', 'ore', 12.5, 9000);
    expect(getShopItem(db, 'loc1', 'ore')).toMatchObject({ stock: 12.5, last_update_at: 9000, max_stock: 50 });
  });
  it('removes a shop item', () => {
    const db = freshDb();
    upsertShopItem(db, row());
    removeShopItem(db, 'loc1', 'ore');
    expect(getShopItem(db, 'loc1', 'ore')).toBeUndefined();
  });
});
