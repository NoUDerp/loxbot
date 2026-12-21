import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { addBalance, getBalance } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getShopItem, upsertShopItem } from '../db/repositories/shopItems.js';
import type { ShopItemRow } from '../types.js';
import { buy } from './market.js';
import { markWanted } from './law.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'mkt', name: 'Market', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'cap', name: 'Cap', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0, weight_g: 40_000 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function shopRow(over: Partial<ShopItemRow> = {}): ShopItemRow {
  return { location_id: 'loc1', item_id: 'ore', buy_price: null, sell_price: null, stock: 20, max_stock: 50, restock_rate: 0, last_update_at: 0, ...over };
}

describe('buy', () => {
  it('debits balance, decrements stock, and grants the item', () => {
    const db = world();
    upsertShopItem(db, shopRow());
    addBalance(db, 'u1', 100);
    expect(buy(db, 'u1', 'ore', 3, 1000).ok).toBe(true); // 3 × 10 = 30
    expect(getBalance(db, 'u1')).toBe(70);
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(17);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3);
  });
  it('rejects when funds are insufficient (mutating nothing)', () => {
    const db = world();
    upsertShopItem(db, shopRow());
    addBalance(db, 'u1', 5);
    expect(buy(db, 'u1', 'ore', 1, 1000).ok).toBe(false); // costs 10
    expect(getBalance(db, 'u1')).toBe(5);
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(20);
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
  });
  it('rejects when stock is insufficient', () => {
    const db = world();
    upsertShopItem(db, shopRow({ stock: 2 }));
    addBalance(db, 'u1', 1000);
    expect(buy(db, 'u1', 'ore', 5, 1000).ok).toBe(false);
    expect(getShopItem(db, 'loc1', 'ore')?.stock).toBe(2);
  });
  it('rejects when the shop does not sell the item / buying disabled', () => {
    const db = world();
    upsertShopItem(db, shopRow({ buy_price: 0 }));
    addBalance(db, 'u1', 1000);
    expect(buy(db, 'u1', 'ore', 1, 1000).ok).toBe(false); // buy disabled
    expect(buy(db, 'u1', 'missing', 1, 1000).ok).toBe(false); // not listed
  });
  it('refuses more than they can carry, and spends nothing (2026-12-21)', () => {
    const db = world();
    upsertShopItem(db, shopRow({ item_id: 'cap', stock: 20 }));
    addBalance(db, 'u1', 1000);
    expect(buy(db, 'u1', 'cap', 10, 1000)).toEqual({ ok: false, reason: "That's 400 kg, and you have room for 300 kg." });
    expect(getStack(db, 'player', 'u1', 'cap')).toBeUndefined();
    expect(getBalance(db, 'u1')).toBe(1000);
    expect(getShopItem(db, 'loc1', 'cap')?.stock).toBe(20);
  });
  it('shops refuse a wanted buyer', () => {
    const db = world();
    upsertShopItem(db, shopRow());
    addBalance(db, 'u1', 100);
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 900);
    const res = buy(db, 'u1', 'ore', 1, 1000);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/wanted/i);
  });
});
