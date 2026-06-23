import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { getBalance } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getShopItem, upsertShopItem } from '../db/repositories/shopItems.js';
import type { ShopItemRow } from '../types.js';
import { sell } from './market.js';
import { markWanted } from './law.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'mkt', name: 'Market', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0, max_stack: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function shopRow(over: Partial<ShopItemRow> = {}): ShopItemRow {
  return { location_id: 'loc1', item_id: 'ore', buy_price: null, sell_price: null, stock: 20, max_stock: 50, restock_rate: 0, last_update_at: 0, ...over };
}

describe('sell', () => {
  it('takes the item, credits balance, and increments stock (uncapped)', () => {
    const db = world();
    upsertShopItem(db, shopRow({ stock: 49 }));
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 0);
    expect(sell(db, 'u1', 'ore', 5, 1000).ok).toBe(true); // 5 × 5 = 25
    expect(getBalance(db, 'u1')).toBe(25);
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(54); // 49 + 5, above max 50 (uncapped)
  });
  it('rejects when the player lacks the item (mutating nothing)', () => {
    const db = world();
    upsertShopItem(db, shopRow());
    expect(sell(db, 'u1', 'ore', 1, 1000).ok).toBe(false);
    expect(getBalance(db, 'u1')).toBe(0);
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(20);
  });
  it('rejects when selling is disabled or item not listed', () => {
    const db = world();
    upsertShopItem(db, shopRow({ sell_price: 0 }));
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 1, 0);
    expect(sell(db, 'u1', 'ore', 1, 1000).ok).toBe(false); // sell disabled
    expect(sell(db, 'u1', 'missing', 1, 1000).ok).toBe(false); // not listed
  });
  it('shops refuse a wanted seller', () => {
    const db = world();
    upsertShopItem(db, shopRow({ stock: 49 }));
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 0);
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 900);
    const res = sell(db, 'u1', 'ore', 5, 1000);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/wanted/i);
  });
});
