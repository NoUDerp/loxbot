# Economy & Market (Phase 3E) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-player credit balance and per-location shops with finite, lazily-restocking stock, where `/buy` and `/sell` atomically move items (via 3A `giveItem`/`takeItem`) and adjust credits.

**Architecture:** A `balance` column on players (+ balance repo helpers); a `shop_items` table + repo (stock + prices per location/item); a pure `world/market.ts` (lazy restock, value-derived pricing, atomic buy/sell); thin `/balance` `/buy` `/sell` and `/gm shop`/`/gm grant` command adapters.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js. Time injected as `now: number`; no `Date.now()`/`Math.random()` in those modules. No rng in the market.
- Prices: `buy_price`/`sell_price` `NULL` → derive (`round(value × margin)`); `0` → that direction disabled; `>0` → explicit. A direction is **available** when the column isn't `0` and the effective price `> 0`.
- Margins: `shop_buy_markup` (default 1.0), `shop_sell_payout` (default 0.5).
- Shops deal in **fungible** items only (`is_unique = 0`); validated at GM-define time.
- Stock is `REAL`; `restock_rate` is **per minute** (`dtMin = (now − last_update_at) / 60000`). Restock is **lazy** (on access), regenerating toward `max_stock` only while below it; selling adds stock **uncapped** and regen never reduces overstock.
- `buy`/`sell` validate before mutating and wrap balance+stock+inventory writes in ONE `db.transaction` that **throws on any `giveItem`/`takeItem` failure** so a partial transaction rolls back.
- Component values (`itemId`) are re-validated server-side in `buy`/`sell`.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) players.balance migration + shop_items table
    repositories/
      players.ts                    (modify) balance in PlayerRow; getBalance, addBalance
      shopItems.ts                  (new) shop stock + prices
      config.ts                     (modify) shop_buy_markup / shop_sell_payout accessors
  world/
    market.ts                       (new) settleShopStock / pricing / shopListing / buy / sell
  commands/
    balance.ts                      (new) /balance
    buy.ts                          (new) /buy
    sell.ts                         (new) /sell
    gm.ts                           (modify) /gm shop set|remove|list|markup|payout, /gm grant
  types.ts                          (modify) PlayerRow.balance, ShopItemRow
README.md                          (modify) Economy section
```

---

### Task 1: Player balance (currency foundation)

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`, `src/db/repositories/players.ts`
- Test: `src/db/repositories/playersBalance.test.ts`

**Interfaces:**
- Produces: `PlayerRow.balance: number`; `getBalance(db, userId): number` (0 when no row); `addBalance(db, userId, delta: number): void` (delta may be negative).

- [ ] **Step 1: Declare `balance` in the players CREATE TABLE in `src/db/schema.ts`**

Add the column to the `players` table definition (after `created_at`'s line — keep it inside the parens):
```sql
  balance INTEGER NOT NULL DEFAULT 0
```
(So the `players` table reads `..., created_at INTEGER NOT NULL, balance INTEGER NOT NULL DEFAULT 0`.)

- [ ] **Step 2: Add the PRAGMA-guarded migration** alongside the existing `imprisoned`/`charge` ones in `src/db/schema.ts`

```ts
  if (!playerCols.includes('balance')) db.exec('ALTER TABLE players ADD COLUMN balance INTEGER NOT NULL DEFAULT 0');
```
(`playerCols` is already computed for the imprisoned/charge migrations — reuse it.)

- [ ] **Step 3: Add `balance` to `PlayerRow` in `src/types.ts`**

```ts
  balance: number;
```
(Add it to the existing `PlayerRow` interface — `createPlayer` does not set it; it defaults to 0 via the DDL, and re-register leaves it untouched.)

- [ ] **Step 4: Write the failing test** in `src/db/repositories/playersBalance.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer } from './players.js';
import { addBalance, getBalance } from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: null, now: 0 });
  return db;
}

describe('player balance', () => {
  it('defaults to 0 for a new player', () => {
    const db = freshDb();
    expect(getBalance(db, 'u1')).toBe(0);
  });
  it('returns 0 for an unknown player', () => {
    const db = freshDb();
    expect(getBalance(db, 'nobody')).toBe(0);
  });
  it('adds and subtracts credits', () => {
    const db = freshDb();
    addBalance(db, 'u1', 100);
    expect(getBalance(db, 'u1')).toBe(100);
    addBalance(db, 'u1', -30);
    expect(getBalance(db, 'u1')).toBe(70);
  });
});
```

- [ ] **Step 5: Run to verify it fails**

Run: `npm test -- src/db/repositories/playersBalance.test.ts`
Expected: FAIL — `getBalance`/`addBalance` not exported.

- [ ] **Step 6: Implement `getBalance` / `addBalance` in `src/db/repositories/players.ts`**

```ts
export function getBalance(db: Db, userId: string): number {
  const row = db.prepare('SELECT balance FROM players WHERE user_id = ?').get(userId) as { balance: number } | undefined;
  return row?.balance ?? 0;
}

export function addBalance(db: Db, userId: string, delta: number): void {
  db.prepare('UPDATE players SET balance = balance + ? WHERE user_id = ?').run(delta, userId);
}
```

- [ ] **Step 7: Run to verify it passes**

Run: `npm test -- src/db/repositories/playersBalance.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 8: Build, lint, commit**

Run: `npm run build && npm run lint`
```bash
git add src/db/schema.ts src/types.ts src/db/repositories/players.ts src/db/repositories/playersBalance.test.ts
git commit -m "feat: add player credit balance"
```

---

### Task 2: Shop items repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/shopItems.ts`
- Test: `src/db/repositories/shopItems.test.ts`

**Interfaces:**
- Produces (type): `ShopItemRow { location_id, item_id, buy_price: number | null, sell_price: number | null, stock: number, max_stock: number, restock_rate: number, last_update_at: number }`.
- Produces (repo): `getShopItem(db, locationId, itemId): ShopItemRow | undefined`, `listShopItems(db, locationId): ShopItemRow[]`, `upsertShopItem(db, row: ShopItemRow)`, `setShopStock(db, locationId, itemId, stock, lastUpdateAt)`, `removeShopItem(db, locationId, itemId)`.

- [ ] **Step 1: Append the `shop_items` table to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS shop_items (
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  buy_price INTEGER,
  sell_price INTEGER,
  stock REAL NOT NULL,
  max_stock REAL NOT NULL,
  restock_rate REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, item_id)
);
```

- [ ] **Step 2: Add `ShopItemRow` to `src/types.ts`**

```ts
export interface ShopItemRow {
  location_id: string;
  item_id: string;
  buy_price: number | null;
  sell_price: number | null;
  stock: number;
  max_stock: number;
  restock_rate: number;
  last_update_at: number;
}
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/shopItems.test.ts`

```ts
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
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/shopItems.test.ts`
Expected: FAIL — cannot find module `./shopItems.js`.

- [ ] **Step 5: Implement `src/db/repositories/shopItems.ts`**

```ts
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
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/shopItems.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/shopItems.ts src/db/repositories/shopItems.test.ts
git commit -m "feat: add shop items schema, type, and repository"
```

---

### Task 3: Pricing, restock, and listing (market reads)

**Files:**
- Modify: `src/db/repositories/config.ts`
- Create: `src/world/market.ts` (read helpers this task; buy/sell appended in Tasks 4–5)
- Test: `src/world/marketReads.test.ts`

**Interfaces:**
- Consumes: `getConfig`/`setConfig` (config); `getItemDef` (itemDefs); `getShopItem`/`listShopItems`/`setShopStock` (shopItems); `Db`/`ShopItemRow`.
- Produces (config): `getShopBuyMarkup(db): number` (default 1.0), `setShopBuyMarkup(db, n)`, `getShopSellPayout(db): number` (default 0.5), `setShopSellPayout(db, n)`. (market): `settleShopStock(db, locationId, itemId, now)`, `effectiveBuyPrice(db, item: ShopItemRow): number`, `effectiveSellPrice(db, item: ShopItemRow): number`, `buyAvailable(db, item): boolean`, `sellAvailable(db, item): boolean`, `shopListing(db, locationId, now): ShopListingEntry[]` (settles each item to `now`) where `ShopListingEntry = { itemId, name, buyPrice, sellPrice, buyAvailable, sellAvailable, stock }`.

- [ ] **Step 1: Add config accessors to `src/db/repositories/config.ts`**

```ts
export function getShopBuyMarkup(db: Db): number {
  const v = getConfig(db, 'shop_buy_markup');
  return v === undefined ? 1.0 : Number(v);
}
export function setShopBuyMarkup(db: Db, value: number): void {
  setConfig(db, 'shop_buy_markup', String(value));
}
export function getShopSellPayout(db: Db): number {
  const v = getConfig(db, 'shop_sell_payout');
  return v === undefined ? 0.5 : Number(v);
}
export function setShopSellPayout(db: Db, value: number): void {
  setConfig(db, 'shop_sell_payout', String(value));
}
```

- [ ] **Step 2: Write the failing test** in `src/world/marketReads.test.ts`

```ts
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
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/marketReads.test.ts`
Expected: FAIL — cannot find module `./market.js`.

- [ ] **Step 4: Implement `src/world/market.ts`** (reads)

```ts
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
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/marketReads.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/config.ts src/world/market.ts src/world/marketReads.test.ts
git commit -m "feat: add market pricing, restock, and listing"
```

---

### Task 4: `buy`

**Files:**
- Modify: `src/world/market.ts` (append)
- Test: `src/world/marketBuy.test.ts`

**Interfaces:**
- Consumes: `getPlayer`/`getBalance`/`addBalance` (players); `getShopItem`/`setShopStock` (shopItems); `giveItem` (inventory); `settleShopStock`/`effectiveBuyPrice`/`buyAvailable` (Task 3).
- Produces: `buy(db, userId, itemId, qty, now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** in `src/world/marketBuy.test.ts`

```ts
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

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'mkt', name: 'Market', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'cap', name: 'Cap', description: '', rarity: 'common', value: 10, kind: 'material', is_unique: 0, max_stack: 5 });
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
  it('rolls back when the granted item would exceed max_stack', () => {
    const db = world();
    upsertShopItem(db, shopRow({ item_id: 'cap', stock: 20 }));
    addBalance(db, 'u1', 1000);
    expect(buy(db, 'u1', 'cap', 10, 1000).ok).toBe(false); // cap max_stack 5
    expect(getBalance(db, 'u1')).toBe(1000);
    expect(getShopItem(db, 'loc1', 'cap')?.stock).toBe(20);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/marketBuy.test.ts`
Expected: FAIL — `buy` is not exported.

- [ ] **Step 3: Append to `src/world/market.ts`**

Add to the import block (merge): `getPlayer, getBalance, addBalance` from `'../db/repositories/players.js'`; `giveItem` from `'./inventory.js'`. (`getShopItem`/`setShopStock` already imported; `effectiveBuyPrice`/`settleShopStock`/`buyAvailable` are local.)
Append:
```ts
export function buy(db: Db, userId: string, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return { ok: false, reason: 'You must be at a shop to buy.' };
  const loc = player.current_location_id;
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/marketBuy.test.ts src/world/marketReads.test.ts`
Expected: PASS (buy 5 + reads 5).

- [ ] **Step 5: Commit**

```bash
git add src/world/market.ts src/world/marketBuy.test.ts
git commit -m "feat: add market buy (atomic balance/stock/inventory)"
```

---

### Task 5: `sell`

**Files:**
- Modify: `src/world/market.ts` (append)
- Test: `src/world/marketSell.test.ts`

**Interfaces:**
- Consumes: `getPlayer`/`getBalance`/`addBalance`; `getShopItem`/`setShopStock`; `takeItem` (inventory); `settleShopStock`/`effectiveSellPrice`/`sellAvailable`.
- Produces: `sell(db, userId, itemId, qty, now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** in `src/world/marketSell.test.ts`

```ts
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
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/marketSell.test.ts`
Expected: FAIL — `sell` is not exported.

- [ ] **Step 3: Append to `src/world/market.ts`**

Add `takeItem` to the existing `'./inventory.js'` import (merge with `giveItem`). Append:
```ts
export function sell(db: Db, userId: string, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return { ok: false, reason: 'You must be at a shop to sell.' };
  const loc = player.current_location_id;
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (!getShopItem(db, loc, itemId)) return { ok: false, reason: 'This shop does not buy that.' };
  settleShopStock(db, loc, itemId, now);
  const item = getShopItem(db, loc, itemId)!;
  if (!sellAvailable(db, item)) return { ok: false, reason: 'They are not buying that here.' };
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/marketSell.test.ts src/world/marketBuy.test.ts src/world/marketReads.test.ts`
Expected: PASS (sell 3 + buy 5 + reads 5).

- [ ] **Step 5: Commit**

```bash
git add src/world/market.ts src/world/marketSell.test.ts
git commit -m "feat: add market sell (atomic inventory/balance/stock)"
```

---

### Task 6: `/balance` and `/buy` commands

**Files:**
- Create: `src/commands/balance.ts`, `src/commands/buy.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `getBalance`, `shopListing`, `buy`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/balance` and `/buy`.

- [ ] **Step 1: Implement `src/commands/balance.ts`**

```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import type { Command } from '../types.js';

const balance: Command = {
  data: new SlashCommandBuilder().setName('balance').setDescription('Show your credit balance.'),
  async execute(interaction) {
    const db = getDb();
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to register a character first.', ephemeral: true });
      return;
    }
    await interaction.reply({ content: `💳 You have ${getBalance(db, interaction.user.id)} credits.`, ephemeral: true });
  },
};

export default balance;
```

- [ ] **Step 2: Implement `src/commands/buy.ts`**

(Mirror `src/commands/drop.ts`'s select/collector pattern — read it first. The menu lists the location's buyable shop items with price + stock; selecting buys one unit. `buy` re-validates server-side.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { buy, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const buyCommand: Command = {
  data: new SlashCommandBuilder().setName('buy').setDescription('Buy an item from the shop at your location.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a shop to buy.', ephemeral: true });
      return;
    }
    const buyable = shopListing(db, player.current_location_id, Date.now()).filter((e) => e.buyAvailable && e.stock >= 1);
    if (buyable.length === 0) {
      await interaction.reply({ content: 'Nothing is for sale here.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('buy:item').setPlaceholder('Buy what?')
      .addOptions(buyable.slice(0, 25).map((e) => ({ label: `${e.name} — ${e.buyPrice}cr`, description: `In stock: ${Math.floor(e.stock)}`.slice(0, 100), value: e.itemId })));
    await interaction.reply({ content: 'Choose an item to buy:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = buy(db, userId, i.values[0], 1, Date.now());
      await interaction.editReply({ content: result.ok ? 'Purchased.' : `Cannot buy: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Purchase cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default buyCommand;
```

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (If `getPlayer` and `getBalance` from the same module trip a duplicate-import lint rule, merge them into one import line.)

- [ ] **Step 4: Commit**

```bash
git add src/commands/balance.ts src/commands/buy.ts
git commit -m "feat: add /balance and /buy commands"
```

---

### Task 7: `/sell` command

**Files:**
- Create: `src/commands/sell.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `shopListing`, `sell`, `getItemDef`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/sell`.

- [ ] **Step 1: Implement `src/commands/sell.ts`**

(The menu = items the player holds (fungible stacks) that this shop buys. Mirror `drop.ts`.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import { sell, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const sellCommand: Command = {
  data: new SlashCommandBuilder().setName('sell').setDescription('Sell an item to the shop at your location.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a shop to sell.', ephemeral: true });
      return;
    }
    const buying = new Map(shopListing(db, player.current_location_id, Date.now()).filter((e) => e.sellAvailable).map((e) => [e.itemId, e]));
    const held = holderContents(db, { type: 'player', id: userId }).stacks.filter((s) => buying.has(s.itemId));
    if (held.length === 0) {
      await interaction.reply({ content: 'You have nothing this shop will buy.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('sell:item').setPlaceholder('Sell what?')
      .addOptions(held.slice(0, 25).map((s) => ({ label: `${s.name} (×${s.quantity})`, description: `+${buying.get(s.itemId)!.sellPrice}cr each`.slice(0, 100), value: s.itemId })));
    await interaction.reply({ content: 'Choose an item to sell:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = sell(db, userId, i.values[0], 1, Date.now());
      await interaction.editReply({ content: result.ok ? 'Sold.' : `Cannot sell: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Sale cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default sellCommand;
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass.

- [ ] **Step 3: Commit**

```bash
git add src/commands/sell.ts
git commit -m "feat: add /sell command"
```

---

### Task 8: GM shop tooling + grant + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `getShopItem`/`upsertShopItem`/`removeShopItem`/`listShopItems` (shopItems); `getItemDef` (itemDefs); `setShopBuyMarkup`/`setShopSellPayout` (config); `addBalance` (players).

- [ ] **Step 1: Add the `shop` group and `grant` subcommand to the `/gm` builder in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first to match the group/dispatch/reply style. Add:
```ts
    .addSubcommandGroup((g) =>
      g.setName('shop').setDescription('Shops & prices')
        .addSubcommand((s) => s.setName('set').setDescription('Create/update a shop item')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id (fungible)').setRequired(true))
          .addNumberOption((o) => o.setName('max').setDescription('Max stock').setRequired(true))
          .addNumberOption((o) => o.setName('restock').setDescription('Restock per minute').setRequired(true))
          .addIntegerOption((o) => o.setName('buy').setDescription('Buy price (omit=derive, 0=disable)'))
          .addIntegerOption((o) => o.setName('sell').setDescription('Sell price (omit=derive, 0=disable)')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a shop item')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List shop items')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true)))
        .addSubcommand((s) => s.setName('markup').setDescription('Set global buy markup')
          .addNumberOption((o) => o.setName('value').setDescription('Multiplier on value').setRequired(true)))
        .addSubcommand((s) => s.setName('payout').setDescription('Set global sell payout')
          .addNumberOption((o) => o.setName('value').setDescription('Multiplier on value').setRequired(true))))
    .addSubcommand((s) => s.setName('grant').setDescription('Grant (or deduct) credits')
      .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('Credits (may be negative)').setRequired(true)))
```

- [ ] **Step 2: Add the dispatch in `src/commands/gm.ts`**

Add imports (merge): `import { getShopItem, listShopItems, removeShopItem, upsertShopItem } from '../db/repositories/shopItems.js';` and `import { setShopBuyMarkup, setShopSellPayout } from '../db/repositories/config.js';` (merge config into the existing config import line). `getItemDef` (itemDefs) and `addBalance` (players) are likely already imported — do NOT duplicate; add whichever is missing. Add the `shop` group branch and a top-level `grant` branch alongside the others, following the `message` pattern. `set` validates the item exists and is fungible, and preserves existing stock on edit (init to `max` on create); `grant` uses `addBalance`. The `set`/`grant` use `Date.now()` for the new row's `last_update_at`:
```ts
    } else if (group === 'shop') {
      const loc = interaction.options.getChannel('location', true).id;
      if (sub === 'set') {
        const itemId = interaction.options.getString('item', true);
        const def = getItemDef(db, itemId);
        if (!def) {
          message = `No such item "${itemId}".`;
        } else if (def.is_unique === 1) {
          message = 'Shops can only deal in fungible (non-unique) items.';
        } else {
          const existing = getShopItem(db, loc, itemId);
          const max = interaction.options.getNumber('max', true);
          upsertShopItem(db, {
            location_id: loc, item_id: itemId,
            buy_price: interaction.options.getInteger('buy'),
            sell_price: interaction.options.getInteger('sell'),
            max_stock: max,
            restock_rate: interaction.options.getNumber('restock', true),
            stock: existing ? existing.stock : max,
            last_update_at: existing ? existing.last_update_at : Date.now(),
          });
          message = 'Shop item set.';
        }
      } else if (sub === 'remove') {
        removeShopItem(db, loc, interaction.options.getString('item', true));
        message = 'Shop item removed.';
      } else if (sub === 'list') {
        const rows = listShopItems(db, loc);
        message = rows.length
          ? rows.map((r) => `${r.item_id} — buy ${r.buy_price ?? 'auto'} / sell ${r.sell_price ?? 'auto'} · stock ${Math.floor(r.stock)}/${r.max_stock}`).join('\n')
          : 'No shop items here.';
      } else if (sub === 'markup') {
        setShopBuyMarkup(db, interaction.options.getNumber('value', true));
        message = 'Buy markup set.';
      } else {
        setShopSellPayout(db, interaction.options.getNumber('value', true));
        message = 'Sell payout set.';
      }
    } else if (sub === 'grant') {
      addBalance(db, interaction.options.getUser('player', true).id, interaction.options.getInteger('amount', true));
      message = 'Credits updated.';
    }
```
(Note: `grant` is a top-level subcommand, so its branch checks `sub === 'grant'` with no group — place it where the other top-level subcommands like `backup` are dispatched, consistent with the file's existing group-vs-top-level handling.)

- [ ] **Step 3: Update `README.md`** — add an "Economy & Market (Phase 3E)" section consistent with the existing per-phase sections:

```markdown
### Economy & Market (Phase 3E)

Credits are the coin of the realm. Check yours with `/balance`. At a location that has a shop,
`/buy` lists what's for sale (with price and stock) and `/sell` lists what you're carrying that
the shop will take. Shops hold limited stock that **restocks over time**, and what you sell
them goes back on their shelves. Buying costs more than selling pays, so you can't get rich
shuffling goods in and out.

**GM setup:** `/gm shop set location:<chan> item:<id> max:<n> restock:<n> [buy:<n>] [sell:<n>]`
(omit a price to derive it from the item's value; set it to 0 to disable that direction; items
must be fungible). `/gm shop list location:<chan>`, `/gm shop remove location:<chan> item:<id>`,
`/gm shop markup value:<n>` / `/gm shop payout value:<n>` for the global margins, and
`/gm grant player:<user> amount:<n>` to hand out (or remove) credits.
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm shop tooling, /gm grant, and document the economy"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/balance`, `/buy`, `/sell`, and the new
`/gm shop` / `/gm grant` subcommands with Discord.

## Phase 3E acceptance

- Players have a credit `balance` (`/balance`); a GM can `/gm grant` credits.
- A GM can define per-location shop items (fungible only) with finite stock that restocks over
  time; prices derive from `item_defs.value × `margins or per-item overrides; `0` disables a
  direction.
- `/buy` debits credits, decrements stock, and grants the item; `/sell` takes the item, credits
  the player, and returns stock — both atomic (a failed transfer mutates nothing; a `max_stack`
  overflow on buy rolls back).
- Restock is lazy (no timers); selling adds stock uncapped; buying at value vs selling at
  half-value prevents arbitrage.
- All market logic is deterministic and unit-tested against in-memory SQLite; commands and GM
  tooling are thin adapters.
```
