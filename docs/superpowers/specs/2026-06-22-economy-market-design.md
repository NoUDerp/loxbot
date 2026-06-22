# loxbot — Phase 3E: Economy & Market

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3A (`item_defs.value`, `giveItem`/`takeItem`, `holderContents`),
Phase 3B (the lazy node-restock pattern), Phase 1 (players, locations, the
pure-core/injected-adapter + repository patterns).

## Overview

A single **currency** (credits) and **per-location shops**. A player's credits live in a
new `players.balance`. A location is a shop when it has `shop_items`; each shop item carries
a buy price (what a player pays) and a sell price (what a player receives), defaulting to the
item's `value` times a GM-tunable margin, with per-item overrides. Shops hold **finite
stock** that depletes on purchase and **lazily restocks** toward a maximum over time (the
Phase 3B node pattern). `/buy` and `/sell` move items via the 3A `giveItem`/`takeItem`
primitives and adjust the player's balance, all atomically.

## Goals

- A per-player credit `balance` with `/balance`, plus a GM `/gm grant` to mint/adjust it.
- Per-location shops with finite, lazily-restocking stock per item.
- Prices derive from `item_defs.value` × GM-tunable margins, overridable per shop item; a
  spread (buy ≥ sell) so round-tripping loses money.
- `/buy` and `/sell` — atomic balance+stock+inventory updates; reuse 3A item primitives.
- GM tooling to define shops, prices, stock, and the global margins.

## Non-goals (this slice)

Per-shop credit budgets (shop credits are infinite — a noted seam). Player-to-player
currency transfer or stealing credits (a `balance` is a clean target for a future slice).
Shops dealing in **unique** items (collectibles move via 3C trade, not NPC shops).
Dynamic/supply-demand pricing (prices are static config). Auction houses, player-run shops,
banking/interest. Currency in mining/crafting rewards (those grant items, not credits).

## Architecture

Repositories + a pure module + thin command adapters, matching every prior slice.

- **`src/db/repositories/players.ts`** (modify) — add `balance` to `PlayerRow`/`createPlayer`;
  add `getBalance(db, userId)` and `addBalance(db, userId, delta)`.
- **`src/db/repositories/shopItems.ts`** (new) — shop stock + prices per (location, item).
- **`src/db/repositories/config.ts`** (modify) — `shop_buy_markup` / `shop_sell_payout`
  accessors.
- **`src/world/market.ts`** (new, pure) — `settleShopStock`, `effectiveBuyPrice`,
  `effectiveSellPrice`, `shopListing`, `buy`, `sell`. Reuses `giveItem`/`takeItem`; no
  discord.js; `now` injected (no rng).
- **`src/commands/balance.ts`**, **`buy.ts`**, **`sell.ts`** (new).
- **`src/commands/gm.ts`** (modify) — `/gm shop set|remove|list`, `/gm shop markup|payout`,
  `/gm grant`.

Pure `world/market.ts` is unit-tested against in-memory SQLite with injected `now`; no
discord.js, no `Date.now()`/`Math.random()`.

## Data model (SQLite)

```
-- players gains:
--   balance INTEGER NOT NULL DEFAULT 0      (credits)

shop_items(
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,          -- references item_defs.id; must be fungible (is_unique=0)
  buy_price INTEGER,              -- NULL = derive (value×buy_markup); 0 = buying disabled; >0 = explicit
  sell_price INTEGER,             -- NULL = derive (value×sell_payout); 0 = selling disabled; >0 = explicit
  stock REAL NOT NULL,            -- current buy-able stock
  max_stock REAL NOT NULL,        -- regen ceiling
  restock_rate REAL NOT NULL,     -- units per minute, regen toward max while below
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, item_id)
)

config keys:
  shop_buy_markup     (default 1.0)   -- multiplier on value for the buy price
  shop_sell_payout    (default 0.5)   -- multiplier on value for the sell price
```

Additive migration: add the `players.balance` column if absent (PRAGMA-guarded, like the
Phase 2D `imprisoned`/`charge` columns) and declare it in the `CREATE TABLE`. `shop_items`
is a new `CREATE TABLE IF NOT EXISTS`. Times are **milliseconds**; `restock_rate` is
**per minute** (`dtMin = (now − last_update_at) / 60000`).

## Currency (`players.ts`)

- `players.balance` (credits), default 0. `createPlayer` sets it (default 0).
- `getBalance(db, userId): number`; `addBalance(db, userId, delta): void` (delta may be
  negative; the caller guarantees it never drives the balance below 0 — `buy` checks first).

## Stock & pricing (`world/market.ts`, pure)

- **`settleShopStock(db, locationId, itemId, now)`** — load the shop item; `dtMin =
  (now − last_update_at)/60000`; if `dtMin > 0` and `stock < max_stock`, set
  `stock = min(max_stock, stock + restock_rate·dtMin)`; always advance `last_update_at = now`.
  (This is mining's idle-regen, without concurrency. Selling can push `stock` above
  `max_stock`; regen never reduces it — overstock simply sits until bought down.)
- **`effectiveBuyPrice(db, shopItem): number`** — `buy_price` when non-null, else
  `round(getItemDef(item).value × shop_buy_markup)`. **`effectiveSellPrice`** likewise with
  `shop_sell_payout`. Buying is available when the effective buy price `> 0` AND `buy_price`
  is not an explicit `0`; selling likewise.
- **`shopListing(db, locationId)`** — the shop's items with their settled stock and effective
  buy/sell prices, for the `/buy` and `/sell` menus.

## Buy / sell (`world/market.ts`, pure)

- **`buy(db, userId, itemId, qty, now): { ok, reason? }`** — player active and at a location
  whose shop lists `itemId`; `settleShopStock`; require buying enabled, `stock ≥ qty`, and
  `balance ≥ effectiveBuyPrice × qty`. Then in one `db.transaction`: `addBalance(−price×qty)`,
  decrement `stock` by qty, `giveItem(player, itemId, qty)`. If `giveItem` fails (e.g.
  `max_stack`), throw to roll back.
- **`sell(db, userId, itemId, qty, now): { ok, reason? }`** — player at a shop listing
  `itemId`; `settleShopStock`; require selling enabled and the player holds `qty`. Then in one
  `db.transaction`: `takeItem(player, itemId, qty)`, `addBalance(+price×qty)`, increment
  `stock` by qty (uncapped). If `takeItem` fails, throw to roll back.

Both validate before mutating and wrap the multi-row change in a transaction (throw-on-failure
rollback), so a partial buy/sell can't corrupt balance, stock, or inventory.

## Commands

- **`/balance`** — ephemeral; the player's credits.
- **`/buy`** — ephemeral; select from the current location's shop items (label = name; option
  description = `price · stock · affordability`); on selection `buy` one unit (qty 1 per
  invocation; repeatable). Reject when not at a shop / nothing buyable.
- **`/sell`** — ephemeral; select from items the player holds that this shop buys; on selection
  `sell` one unit. Reject when not at a shop / nothing the shop buys.
- **GM (all `isGm`-gated):**
  - `/gm shop set location:<chan> item:<id> max:<n> restock:<n> [buy:<n>] [sell:<n>]` — create/
    update a shop item (validates the item exists and is **fungible**); omitting `buy`/`sell`
    leaves them NULL (derive); `0` disables that direction. Initializes `stock` to `max` on
    first create.
  - `/gm shop remove location:<chan> item:<id>` — remove a shop item.
  - `/gm shop list [location:<chan>]` — list shop items (price, stock).
  - `/gm shop markup value:<n>` / `/gm shop payout value:<n>` — set the global margins.
  - `/gm grant player:<user> amount:<n>` — add (or subtract) credits.

## Seams (designed-for, not wired here)

- `players.balance` is a clean target for a future **steal/transfer credits** slice and for
  banking/interest.
- A per-shop **credit budget** (shops that can run out of money to pay sellers) extends
  `shop_items`/a shop row later; shop credits are infinite now.
- Crafting/mining can grant credits later (they grant items now).
- Player-run shops / dynamic pricing build on the static shop model.

## Error handling & reliability

- All market logic is synchronous and pure; failures surface via the existing command
  try/catch + `errorReporter`. Buy/sell wrap their balance+stock+inventory writes in
  `db.transaction` and throw on any `giveItem`/`takeItem` failure so nothing partially applies.
- No new timers: restock is **lazy** (computed from `last_update_at` on access), so a crash
  loses nothing and there is nothing to reconcile on restart.
- `buy` checks `balance ≥ cost` and `stock ≥ qty` before mutating; `addBalance` is only driven
  negative by `buy` after that check. Non-positive `qty` is rejected.
- Component values (`itemId`) are re-validated server-side in `buy`/`sell` (shop lists it,
  direction enabled, funds/stock/holdings sufficient) — never trusted as authorization.

## Testing

- Unit (in-memory SQLite, injected `now`):
  - players balance: `getBalance` default 0; `addBalance` adds and subtracts; round-trips.
  - `shopItems` repo round-trip (set/get/list/remove; null vs explicit prices).
  - `settleShopStock`: regen toward max and caps at max; no change when at/above max or
    `dtMin ≤ 0`; overstock (above max) is left untouched.
  - `effectiveBuyPrice`/`effectiveSellPrice`: derived from value×margin when null; explicit
    override; `0` disables the direction; the buy>sell spread holds at default margins.
  - `buy`: success debits balance, decrements stock, gives the item; rejects on insufficient
    funds, insufficient stock, buying-disabled, not-at-shop, item-not-listed — **mutating
    nothing**; `max_stack` overflow on the granted item rolls back (balance + stock unchanged).
  - `sell`: success credits balance, increments stock, takes the item; rejects when the player
    lacks the item or selling is disabled — mutating nothing.
  - `shopListing` reflects settled stock + effective prices.
- `/balance`, `/buy`, `/sell`, and the `/gm shop`/`/gm grant` subcommands are thin adapters,
  verified manually.

## Decisions (settled)

- **Currency:** a dedicated per-player `balance` (not money-as-item); transfer/steal is a seam.
- **Shops:** per-location; prices default to `value × margin` with per-item overrides; a
  buy≥sell spread.
- **Stock:** **finite**, lazily restocking toward `max_stock` (the 3B node pattern); selling
  adds stock uncapped; **shop credits infinite** this slice.
- **Items:** shops deal in **fungible** items only; uniques go through 3C trade.
- **Reuse:** `giveItem`/`takeItem` do all item movement; buy/sell are atomic and validated
  before mutating.
