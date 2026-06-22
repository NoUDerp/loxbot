import { getItemDef } from '../db/repositories/itemDefs.js';
import { getShopItem, listShopItems, setShopStock } from '../db/repositories/shopItems.js';
import { getShopBuyMarkup, getShopSellPayout } from '../db/repositories/config.js';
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
