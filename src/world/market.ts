import { getItemDef } from '../db/repositories/itemDefs.js';
import { isWanted } from './law.js';
import { getShopItem, listShopItems, setShopStock } from '../db/repositories/shopItems.js';
import { getShopBuyMarkup, getShopSellPayout } from '../db/repositories/config.js';
import { getPlayer, getBalance, addBalance } from '../db/repositories/players.js';
import { ifCarried, refuseTooHeavy } from './carry.js';
import { giveItem, takeItem, loadedProblem } from './inventory.js';
import type { Db, ShopItemRow } from '../types.js';

const MS_PER_MIN = 60000;

export interface ShopListingEntry {
  itemId: string;
  name: string;
  buyPrice: number;
  sellPrice: number;
  buyAvailable: boolean;
  sellAvailable: boolean;
  stock: number;
}

export function settleShopStock(db: Db, locationId: string, itemId: string, now: number): void {
  const item = getShopItem(db, locationId, itemId);
  if (!item) return;
  const dtMin = (now - item.last_update_at) / MS_PER_MIN;
  if (dtMin <= 0) return;
  const stock = item.stock < item.max_stock ? Math.min(item.max_stock, item.stock + item.restock_rate * dtMin) : item.stock;
  setShopStock(db, locationId, itemId, stock, now);
}

export function effectiveBuyPrice(db: Db, item: ShopItemRow): number {
  if (item.buy_price !== null) return item.buy_price;
  return Math.round((getItemDef(db, item.item_id)?.value ?? 0) * getShopBuyMarkup(db));
}

export function effectiveSellPrice(db: Db, item: ShopItemRow): number {
  if (item.sell_price !== null) return item.sell_price;
  return Math.round((getItemDef(db, item.item_id)?.value ?? 0) * getShopSellPayout(db));
}

export function buyAvailable(db: Db, item: ShopItemRow): boolean {
  return item.buy_price !== 0 && effectiveBuyPrice(db, item) > 0;
}

export function sellAvailable(db: Db, item: ShopItemRow): boolean {
  return item.sell_price !== 0 && effectiveSellPrice(db, item) > 0;
}

export function shopListing(db: Db, locationId: string, now: number): ShopListingEntry[] {
  return listShopItems(db, locationId).map((base) => {
    settleShopStock(db, locationId, base.item_id, now);
    const item = getShopItem(db, locationId, base.item_id)!;
    return {
      itemId: item.item_id,
      name: getItemDef(db, item.item_id)?.name ?? item.item_id,
      buyPrice: effectiveBuyPrice(db, item),
      sellPrice: effectiveSellPrice(db, item),
      buyAvailable: buyAvailable(db, item),
      sellAvailable: sellAvailable(db, item),
      stock: item.stock,
    };
  });
}

/** Refused, with nothing spent, when it's more than they can carry (2026-12-21). */
export function buy(db: Db, userId: string, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  return ifCarried(db, [userId], () => buyIt(db, userId, itemId, qty, now), refuseTooHeavy);
}
function buyIt(db: Db, userId: string, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return { ok: false, reason: 'You must be at a shop to buy.' };
  if (isWanted(db, userId, now)) return { ok: false, reason: "Merchants won't deal with a wanted criminal." };
  const loc = player.current_location_id;
  if (!Number.isInteger(qty)) return { ok: false, reason: 'Quantity must be a whole number.' };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (!getShopItem(db, loc, itemId)) return { ok: false, reason: 'This shop does not sell that.' };
  settleShopStock(db, loc, itemId, now);
  const item = getShopItem(db, loc, itemId)!;
  if (!buyAvailable(db, item)) return { ok: false, reason: 'That is not for sale here.' };
  if (item.stock < qty) return { ok: false, reason: 'Not enough in stock.' };
  const cost = effectiveBuyPrice(db, item) * qty;
  if (getBalance(db, userId) < cost) return { ok: false, reason: 'You cannot afford that.' };
  try {
    db.transaction(() => {
      addBalance(db, userId, -cost);
      setShopStock(db, loc, itemId, item.stock - qty, now);
      const r = giveItem(db, { type: 'player', id: userId }, itemId, qty, now);
      if (!r.ok) throw new Error(r.reason ?? 'give failed');
    })();
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  return { ok: true };
}

export function sell(db: Db, userId: string, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return { ok: false, reason: 'You must be at a shop to sell.' };
  if (isWanted(db, userId, now)) return { ok: false, reason: "Merchants won't deal with a wanted criminal." };
  const loc = player.current_location_id;
  if (!Number.isInteger(qty)) return { ok: false, reason: 'Quantity must be a whole number.' };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (!getShopItem(db, loc, itemId)) return { ok: false, reason: 'This shop does not buy that.' };
  settleShopStock(db, loc, itemId, now);
  const item = getShopItem(db, loc, itemId)!;
  if (!sellAvailable(db, item)) return { ok: false, reason: 'They are not buying that here.' };
  const loaded = loadedProblem(db, { type: 'player', id: userId }, itemId, qty);
  if (loaded) return { ok: false, reason: loaded };
  const payout = effectiveSellPrice(db, item) * qty;
  try {
    db.transaction(() => {
      const r = takeItem(db, { type: 'player', id: userId }, itemId, qty);
      if (!r.ok) throw new Error(r.reason ?? 'take failed');
      addBalance(db, userId, payout);
      setShopStock(db, loc, itemId, item.stock + qty, now);
    })();
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  return { ok: true };
}
