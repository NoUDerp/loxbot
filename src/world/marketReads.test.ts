import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getShopItem, upsertShopItem } from '../db/repositories/shopItems.js';
import type { ShopItemRow } from '../types.js';
import { buyAvailable, effectiveBuyPrice, effectiveSellPrice, sellAvailable, settleShopStock, shopListing } from './market.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0, max_stack: 0 });
  return db;
}
function row(over: Partial<ShopItemRow> = {}): ShopItemRow {
  return { location_id: 'loc1', item_id: 'ore', buy_price: null, sell_price: null, stock: 20, max_stock: 50, restock_rate: 1, last_update_at: 0, ...over };
}

describe('effective prices', () => {
  it('derive from value × margins when null, with the buy>sell spread', () => {
    const db = world();
    const item = row();
    expect(effectiveBuyPrice(db, item)).toBe(10);  // 10 × 1.0
    expect(effectiveSellPrice(db, item)).toBe(5);  // 10 × 0.5
  });
  it('honor explicit overrides and 0-disables', () => {
    const db = world();
    expect(effectiveBuyPrice(db, row({ buy_price: 25 }))).toBe(25);
    expect(buyAvailable(db, row({ buy_price: 0 }))).toBe(false);   // explicit 0 disables
    expect(sellAvailable(db, row({ sell_price: 7 }))).toBe(true);
    expect(buyAvailable(db, row())).toBe(true);                    // derived > 0
  });
});

describe('settleShopStock', () => {
  it('regenerates toward max and caps there', () => {
    const db = world();
    upsertShopItem(db, row({ stock: 20 }));
    settleShopStock(db, 'loc1', 'ore', 10 * MIN);  // +10
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(30);
    upsertShopItem(db, row({ stock: 45, last_update_at: 0 }));
    settleShopStock(db, 'loc1', 'ore', 10 * MIN);  // 45+10 capped to 50
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(50);
  });
  it('leaves overstock untouched (only advances timestamp)', () => {
    const db = world();
    upsertShopItem(db, row({ stock: 80, last_update_at: 0 }));  // above max 50
    settleShopStock(db, 'loc1', 'ore', 10 * MIN);
    expect(getShopItem(db, 'loc1', 'ore')).toMatchObject({ stock: 80, last_update_at: 10 * MIN });
  });
});

describe('shopListing', () => {
  it('returns settled stock + effective prices + availability + name', () => {
    const db = world();
    upsertShopItem(db, row({ stock: 20, last_update_at: 0 }));
    const listing = shopListing(db, 'loc1', /* now */ 5 * MIN);
    expect(listing).toHaveLength(1);
    expect(listing[0]).toMatchObject({ itemId: 'ore', name: 'Ore', buyPrice: 10, sellPrice: 5, buyAvailable: true, sellAvailable: true, stock: 25 });
  });
});
