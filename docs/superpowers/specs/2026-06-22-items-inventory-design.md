# loxbot — Phase 3A: Items & Inventory

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (locations, players, per-player visibility, the
pure-core/injected-adapter + repository patterns). Foundation for all of Phase 3.

## Overview

The item foundation for the economy. A GM-defined **item catalog** describes item
types; items are **hybrid**: fungible types stack by quantity, while `unique` types
are one-of-a-kind **instances** carrying a **history log** (the "rare prize with a
past"). Items are held by a unified **holder** — a player (their inventory) or a
location (dropped on the ground) — so `/drop` and `/pickup` are just moves between
holders. Players see their stuff with `/inventory`; GMs author the catalog and
give/take items. Player-to-player trade/sell/steal (3C), mining (3B), crafting (3D),
market (3E), and starships/fuel (3F) all build on this.

## Goals

- A GM-authored catalog of item types: fungible (stackable) and `unique` (instanced).
- Per-holder storage where a holder is a **player** or a **location**.
- Fungible items stack (quantity, optional `max_stack`); unique items are distinct
  instances with a provenance **history** log.
- `/inventory` (a player's stacks + instances); `/drop` and `/pickup` move items
  between the player and their current location.
- GM `/gm item define|remove|list|give|take`.
- Clean seams: `kind='fuel'` is the future charter fuel; `value` feeds the 3E market;
  mining/loot deposit into stacks; unique `history` is extensible.

## Non-goals (this slice)

Player-to-player transfer / sell / steal (3C). Mining / gathering (3B). Crafting (3D).
Currency / shops / market (3E). Starship/fuel wiring (3F). Item-driven stats/equipment
effects. Per-stack weight or inventory capacity limits.

## Architecture

Repositories + a pure operations module + thin commands, matching every prior slice.

- **`src/db/repositories/itemDefs.ts`** — the catalog (define/get/list/remove).
- **`src/db/repositories/inventoryStacks.ts`** — fungible stacks per holder.
- **`src/db/repositories/itemInstances.ts`** — unique instances per holder + history.
- **`src/world/inventory.ts`** — PURE operations (no discord.js): `giveItem`,
  `takeItem`, `dropItem`, `pickUpItem`, `holderContents`, and the history helper.
  Holder-agnostic; unit-tested against in-memory SQLite.
- **`src/commands/inventory.ts`** — `/inventory`.
- **`src/commands/drop.ts`** — `/drop` (select among your items).
- **`src/commands/pickup.ts`** — `/pickup` (select among items at your location).
- **`src/commands/gm.ts`** (modify) — `/gm item define|remove|list|give|take`.

Time (for history timestamps) is injected as `now: number`. No randomness — unique
instance ids are SQLite autoincrement rowids.

## Data model (SQLite)

```
item_defs(
  id TEXT PRIMARY KEY,                  -- short id, e.g. 'iron_ore', 'fuel_cell'
  name TEXT NOT NULL,                   -- display name
  description TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT 'common',
  value INTEGER NOT NULL DEFAULT 0,     -- nominal value (consumed by 3E market)
  kind TEXT NOT NULL DEFAULT 'material',-- tag: material | fuel | gear | key | ...
  is_unique INTEGER NOT NULL DEFAULT 0, -- 0 = fungible/stackable, 1 = instanced
  max_stack INTEGER NOT NULL DEFAULT 0  -- per-stack cap for fungible (0 = unlimited)
)

inventory_stacks(                       -- fungible holdings
  holder_type TEXT NOT NULL,            -- 'player' | 'location'
  holder_id TEXT NOT NULL,              -- user id or location id
  item_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,            -- > 0 (rows with quantity 0 are deleted)
  PRIMARY KEY (holder_type, holder_id, item_id)
)

item_instances(                         -- unique, one row per instance
  instance_id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  holder_type TEXT NOT NULL,            -- 'player' | 'location'
  holder_id TEXT NOT NULL,
  history TEXT NOT NULL DEFAULT '[]'    -- JSON array of provenance events
)
```

A **holder** is `{ type: 'player' | 'location', id }`. Player inventories and
location "ground" stockpiles share the same tables — the only difference is
`holder_type`.

## Operations (`world/inventory.ts`, pure)

- **`giveItem(db, holder, itemId, qty, now)`**: fungible → upsert the stack (`quantity
  += qty`), rejecting if `max_stack > 0` and the result would exceed it; unique →
  create `qty` instances at the holder, each seeded with a `created` history event.
- **`takeItem(db, holder, itemId, qty, now)`** / instance variant: fungible → decrement
  (delete the row at 0; reject if insufficient); unique → remove a specific instance.
- **`dropItem(db, userId, ...)`**: move from the player holder to the player's current
  **location** holder (fungible quantity transfer; unique instance re-homed with a
  `dropped` history event). Rejects if the player has no current location.
- **`pickUpItem(db, userId, ...)`**: move from the current location holder to the
  player (fungible transfer; unique instance re-homed with a `picked_up` event).
- **`holderContents(db, holder)`**: `{ stacks: [...], instances: [...] }` joined with
  `item_defs` for display.
- **History helper**: appends `{ event, at: now, ... }` to an instance's `history`
  JSON on create / give / drop / pickup. (Trade events come in 3C, reusing it.)

Moves that touch two holders (drop/pickup) wrap their writes in a `db.transaction` so a
partial move can't duplicate or lose an item.

## Commands

- **`/inventory`** — ephemeral: your fungible stacks (item · qty · rarity) and your
  unique instances (name · rarity). Empty-state message when you hold nothing.
- **`/drop`** — select one of your items (stack → drops 1, or a qty option later; unique
  → that instance) into your current location. Rejects if not at a location.
- **`/pickup`** — select-menu of items currently at your location; picks one up.
- **`/gm item define id:<id> name:<name> [rarity] [value] [kind] [unique] [max-stack]
  [description]`**, **`/gm item remove item:<id>`**, **`/gm item list`**,
  **`/gm item give player:<user> item:<id> [qty]`**, **`/gm item take player:<user>
  item:<id> [qty]`**. All `isGm`-gated.

## Seams (designed-for, not wired here)

- `kind='fuel'` is the item the **Phase 3F charter** consumes; nothing references fuel
  here.
- `value` is read by the **3E market**; stored, unused now.
- **3B mining** and weather's **`loot_modifier`** deposit into `inventory_stacks` via
  `giveItem`.
- **3C trade/sell/steal** move items between two player holders, reusing the move
  primitive + history helper.
- Unique **`history`** is the extensible provenance log later phases append to.

## Error handling & reliability

- All logic is synchronous and pure; failures surface via the existing command
  try/catch + `errorReporter`. Drop/pickup writes are transactional.
- No new timers — nothing to reconcile on restart; holdings are persisted DB state.
- Fungible operations never leave zero/negative-quantity rows (deleted at 0; takes
  reject when insufficient). Unique moves are single-instance and idempotent per call.
- Item ids and defs are validated (give/define against a known `item_def`).

## Testing

- Unit (in-memory SQLite, injected `now`): item-def repo round-trip; fungible
  give/take (stacking, `max_stack` cap rejection, delete-at-zero, insufficient-take
  rejection); unique create (N instances) / take instance; `holderContents` join;
  `dropItem`/`pickUpItem` round-trips between player and location holders for BOTH
  fungible and unique, asserting the transactional move and the history events appended
  to instances; give to an unknown item id rejected.
- `/inventory`, `/drop`, `/pickup`, `/gm item` are thin adapters, verified manually.

## Decisions (settled)

- **Hybrid** model: fungible stackable types AND `unique` instanced items with history.
- **Unified holder** model (`player` | `location`) powers `/drop` + `/pickup`.
- 3A includes **catalog + inventory + GM give/take + drop/pickup**; trade/mining/
  crafting/market/starships are later Phase 3 slices.
- Unique instance ids are **autoincrement** (no rng); history is a **JSON event log**.
- `value`/`kind='fuel'`/`loot_modifier` are **seams** consumed by later slices.
