# loxbot — Phase 3F: Starships, Fuel & Charter Transit

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3A (items: ship = `kind='ship'` unique item, fuel = `kind='fuel'` item,
`takeItem`), Phase 2C (off-world transit routes), Phase 1 (the per-player `transits`
machinery: `completeTransit`, `reconcile`, scheduled completion), Phase 2D (`canBoardTransit`
prison gate).

## Overview

Players who own a **starship** and carry **fuel** can `/charter` an existing off-world route
**on demand** — instead of waiting for the scheduled shuttle — flying **solo** and **burning
fuel**. A ship is a unique `kind='ship'` item plus a per-type **`ship_specs`** row
(fuel/speed multipliers); fuel is a single GM-configured item; each route has a base charter
fuel cost. A charter reuses the Phase 1 per-player `transits` machinery (so arrival and
restart-recovery come for free) — it never touches the 2C route-flight slot, and the
scheduled shuttle stays free.

## Goals

- Ships as items with GM-defined per-type stats (`fuel_multiplier`, `speed_multiplier`).
- A single configurable fuel item; per-route base charter fuel cost.
- `/charter`: fly an existing route from your hub on demand, solo, consuming fuel; cost and
  duration scale by the chosen ship's stats.
- Reuse Phase 1 per-player transit (`completeTransit`/`reconcile`) — no new flight/timer code.
- Scheduled shuttles (2C) remain free; only chartering your own ship burns fuel.

## Non-goals (this slice)

Per-instance ship stats/upgrades (specs are per ship *type*). Passenger capacity / group
charters (solo only — the per-player transit mechanism is single-player). Charter to
arbitrary (non-route) destinations. Ship acquisition mechanics (ships are items — buy via 3E,
craft via 3D, or `/gm item`/`/gm grant`-equivalent already work). Ship loss/damage/combat
(Phase 4). Fuel scarcity tuning beyond the per-route cost.

## Architecture

Repositories + a pure module + a small `movement.ts` refactor + thin commands.

- **`src/db/repositories/shipSpecs.ts`** (new) — per-type ship stats (`set/get/list/remove`).
- **`src/db/repositories/transitRoutes.ts`** (modify) — `setRouteCharterFuelCost(db, routeId,
  cost)`; `charter_fuel_cost` added to the table + `TransitRouteRow`.
- **`src/db/repositories/config.ts`** (modify) — `getFuelItemId`/`setFuelItemId`.
- **`src/world/movement.ts`** (modify) — extract a `startTransit(deps, userId, fromId, toId,
  method, durationMs)` core from `beginTransit` (behavior-preserving for existing local moves);
  `beginTransit` keeps its graph validation + duration then calls `startTransit`.
- **`src/world/charter.ts`** (new) — `ownedShips`, `charterableRoutes`, `charterCost`,
  `beginCharter`. Reuses `takeItem`, `startTransit`, `canBoardTransit`; no discord.js beyond
  the injected `MovementDeps` (same as `movement.ts`); `now` injected.
- **`src/commands/charter.ts`** (new) — `/charter`.
- **`src/commands/gm.ts`** (modify) — `/gm ship spec|list`, `/gm charter fuel-item|cost`.

Pure `world/charter.ts` is unit-tested against in-memory SQLite with a stub `MovementDeps`
(the pattern `movement.ts` tests already use); no `Date.now()`/`Math.random()`.

## Data model (SQLite)

```
ship_specs(
  item_id TEXT PRIMARY KEY,         -- references item_defs.id (a kind='ship' item)
  fuel_multiplier REAL NOT NULL,    -- × route base fuel cost
  speed_multiplier REAL NOT NULL    -- × route flight_duration
)

-- transit_routes gains:
--   charter_fuel_cost INTEGER NOT NULL DEFAULT 0   (base fuel units for a charter)

config keys:
  fuel_item_id            (the item id consumed as charter fuel; unset = charters need no fuel)
```

Additive migration: `ship_specs` is a new `CREATE TABLE IF NOT EXISTS`; `charter_fuel_cost` is
a PRAGMA-guarded `ALTER TABLE transit_routes ADD COLUMN ... DEFAULT 0` (and declared in the
`CREATE TABLE`). The 2C `createRoute` is left unchanged (new routes default cost 0); the GM
sets cost via `setRouteCharterFuelCost`.

## Ship ownership & cost (`world/charter.ts`, pure)

- **`ownedShips(db, userId): { instanceId, itemId, name, fuelMultiplier, speedMultiplier }[]`**
  — the player's unique item instances whose def is `kind='ship'` AND has a `ship_specs` row.
- **`charterableRoutes(db, userId): TransitRouteRow[]`** — `listRoutesFromHub(player's current
  location)` (the off-world routes departing the player's hub); empty when not at a hub.
- **`charterCost(route, ship): { fuel: number; durationMs: number }`** —
  `fuel = Math.ceil(route.charter_fuel_cost × ship.fuelMultiplier)`,
  `durationMs = Math.round(route.flight_duration × ship.speedMultiplier)`.

## Charter (`world/charter.ts` + `/charter`)

- **`beginCharter(deps, userId, routeId, shipInstanceId, now): { ok, reason?, arriveAt? }`**:
  1. player active and at a location; `canBoardTransit(db, userId)` true (not imprisoned).
  2. not already travelling (`getTransit`).
  3. route exists and `route.hub_location_id === player.current_location_id` (you charter a
     route that departs your hub).
  4. the player owns the given ship instance (in `ownedShips`).
  5. `cost = charterCost(route, ship)`; if `cost.fuel > 0`: a `fuel_item_id` must be configured
     and the player must hold `≥ cost.fuel` of it — else reject.
  6. In one `db.transaction`: if `cost.fuel > 0`, `takeItem(player, fuel_item_id, cost.fuel)`
     (throw to roll back if it fails); then `startTransit(deps, userId, hub, route.dest,
     'charter', cost.durationMs)` writes the transit + sets location null. Side effects
     (revoke hub view, schedule completion) happen via `startTransit` exactly as a local move.
  - Returns `{ ok: true, arriveAt: now + cost.durationMs }`. Arrival is handled by the
    existing `completeTransit` (moves to the route's destination, grants view, announces);
    restart is handled by the existing movement `reconcile`.

`startTransit` is the `beginTransit` core extracted unchanged (createTransit + setPlayerLocation
null + revokeView(from) + schedule(completeTransit)); `beginCharter` supplies the route's
destination and the ship-scaled duration instead of the graph's.

## Commands

- **`/charter`** — ephemeral. Reject if not at a hub with routes / owns no ship. Select the
  destination route (from the hub); if the player owns more than one ship, select which (else
  use the only one); show the fuel cost + ETA; on confirm, `beginCharter` runs and reports
  departure or the reason (no fuel, imprisoned, already travelling). Uses the established
  select/collector pattern.
- **GM (all `isGm`-gated):**
  - `/gm ship spec item:<id> fuel-mult:<n> speed-mult:<n>` — define/update a ship type's stats
    (validates the item exists and is `kind='ship'`). `/gm ship list`.
  - `/gm charter fuel-item item:<id>` — set the fuel item (`fuel_item_id`).
  - `/gm charter cost route:<routeId> fuel:<n>` — set a route's base charter fuel cost.

## Seams (designed-for, not wired here)

- Per-instance ship stats/upgrades extend `ship_specs` → a per-instance table later.
- Passenger capacity / group charters would need a multi-player flight (the 2C route-flight
  machinery), not the per-player transit used here.
- Ships and fuel are ordinary items: bought (3E), crafted (3D), traded/stolen (3C) already.
- Ship loss / damage / interception is Phase 4 (combat).

## Error handling & reliability

- `beginCharter`'s fuel-consume + transit-begin run in one `db.transaction` that throws on a
  failed `takeItem`, so a charter that can't pay consumes nothing and starts no transit.
- No new timers or tables for the flight itself: a charter is a row in the existing `transits`
  table, so `completeTransit` (arrival) and movement `reconcile` (restart) already cover it.
  The `method='charter'` value distinguishes it for display/flavor only.
- All validation precedes mutation; `canBoardTransit` reuses the prison gate; component values
  (route id, ship instance id) are re-validated server-side in `beginCharter`.
- `startTransit` is behavior-preserving for existing local moves (the refactor only relocates
  code); its tests (the existing movement tests) must still pass.

## Testing

- Unit (in-memory SQLite, injected `now`, stub `MovementDeps`):
  - `shipSpecs` repo round-trip; route `charter_fuel_cost` set/read; `fuel_item_id` config.
  - `ownedShips`: returns only `kind='ship'` instances that have a `ship_specs` row (ignores
    non-ship items and ship items lacking specs).
  - `charterCost`: fuel `ceil(base × fuel_mult)`, duration `round(flight_duration × speed_mult)`.
  - `beginCharter`: success consumes the right fuel amount and starts a transit to the route's
    destination with the scaled duration (assert the `transits` row + player location null);
    rejections — no ship, ship not owned, not at the route's hub, already travelling,
    imprisoned (`canBoardTransit` false), insufficient fuel (**fuel not consumed, no transit
    started**), and `cost.fuel > 0` with no `fuel_item_id` configured.
  - Arrival: after `beginCharter`, `completeTransit` moves the player to the route's destination
    (reusing existing behavior).
  - `beginTransit` still works after the `startTransit` extraction (existing movement tests pass).
- `/charter` and the `/gm ship`/`/gm charter` subcommands are thin adapters, verified manually.

## Decisions (settled)

- **Ship:** a `kind='ship'` unique item + a per-type `ship_specs` row (fuel & speed
  multipliers); owning one gates chartering.
- **Fuel:** a single GM-configured `fuel_item_id`; per-route `charter_fuel_cost` base, scaled
  by the ship's `fuel_multiplier`.
- **Charter:** existing routes from the player's hub, on demand, **solo**, via the Phase 1
  per-player transit (reusing `completeTransit`/`reconcile`); scheduled shuttles stay free.
- **Reuse:** `takeItem` for fuel, `canBoardTransit` for the prison gate, a behavior-preserving
  `startTransit` extraction from `beginTransit` for the flight.
