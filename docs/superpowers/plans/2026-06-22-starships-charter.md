# Starships, Fuel & Charter Transit (Phase 3F) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players who own a ship (a `kind='ship'` item with per-type stats) and carry fuel can `/charter` an existing off-world route on demand, solo, burning fuel — reusing the Phase 1 per-player transit machinery.

**Architecture:** A `ship_specs` table (per-type fuel/speed multipliers) + repo; a `charter_fuel_cost` column on routes + a `fuel_item_id` config; a behavior-preserving `startTransit` extraction from `beginTransit`; a pure `world/charter.ts` (`ownedShips`/`charterableRoutes`/`charterCost`/`beginCharter`); a `/charter` command and `/gm ship`/`/gm charter` tooling. A charter is a row in the existing `transits` table, so arrival (`completeTransit`) and restart (`reconcile`) come for free.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js (charter/movement take an injected `MovementDeps`, as the existing movement code does). Time injected as `now`/`deps.now()`; no `Math.random()` in these modules.
- A **ship** is a unique item with `item_defs.kind === 'ship'` AND a `ship_specs` row; **fuel** is the single config item `fuel_item_id`; a route's charter cost base is `transit_routes.charter_fuel_cost`.
- Charter cost = `Math.ceil(charter_fuel_cost × ship.fuel_multiplier)`; duration = `Math.round(flight_duration × ship.speed_multiplier)`. Times are **milliseconds**; `flight_duration` is already ms (Phase 2C).
- Charters reuse the per-player `transits` machinery (`startTransit` → `completeTransit`/`reconcile`); they do NOT touch the 2C route-flight slot. Scheduled shuttles never consume fuel.
- The `startTransit` extraction must be **behavior-preserving** for existing local moves (existing movement tests stay green).
- `beginCharter` validates everything BEFORE mutating; fuel is consumed only when validation passes and only if `cost.fuel > 0`; `canBoardTransit` (prison gate) is reused. Component values (route id, ship instance id) are re-validated server-side.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) ship_specs table + transit_routes.charter_fuel_cost
    repositories/
      shipSpecs.ts                  (new) per-type ship stats
      transitRoutes.ts              (modify) setRouteCharterFuelCost; TransitRouteRow.charter_fuel_cost
      config.ts                     (modify) getFuelItemId / setFuelItemId
  world/
    movement.ts                     (modify) extract startTransit from beginTransit
    charter.ts                      (new) ownedShips / charterableRoutes / charterCost / beginCharter
  commands/
    charter.ts                      (new) /charter
    gm.ts                           (modify) /gm ship spec|list, /gm charter fuel-item|cost
  types.ts                          (modify) ShipSpecRow; TransitRouteRow.charter_fuel_cost
README.md                          (modify) Starships section
```

---

### Task 1: Ship specs schema + repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/shipSpecs.ts`
- Test: `src/db/repositories/shipSpecs.test.ts`

**Interfaces:**
- Produces (type): `ShipSpecRow { item_id: string; fuel_multiplier: number; speed_multiplier: number }`.
- Produces (repo): `setShipSpec(db, row: ShipSpecRow)` (upsert), `getShipSpec(db, itemId): ShipSpecRow | undefined`, `listShipSpecs(db): ShipSpecRow[]`, `removeShipSpec(db, itemId)`.

- [ ] **Step 1: Append the table to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS ship_specs (
  item_id TEXT PRIMARY KEY,
  fuel_multiplier REAL NOT NULL,
  speed_multiplier REAL NOT NULL
);
```

- [ ] **Step 2: Add `ShipSpecRow` to `src/types.ts`**

```ts
export interface ShipSpecRow { item_id: string; fuel_multiplier: number; speed_multiplier: number; }
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/shipSpecs.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getShipSpec, listShipSpecs, removeShipSpec, setShipSpec } from './shipSpecs.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('shipSpecs repo', () => {
  it('sets, reads, and lists ship specs', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    setShipSpec(db, { item_id: 'hauler', fuel_multiplier: 1.5, speed_multiplier: 1.2 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    expect(listShipSpecs(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.6, speed_multiplier: 0.4 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ fuel_multiplier: 0.6, speed_multiplier: 0.4 });
    expect(listShipSpecs(db)).toHaveLength(1);
  });
  it('removes a spec', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    removeShipSpec(db, 'scout');
    expect(getShipSpec(db, 'scout')).toBeUndefined();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/shipSpecs.test.ts`
Expected: FAIL — cannot find module `./shipSpecs.js`.

- [ ] **Step 5: Implement `src/db/repositories/shipSpecs.ts`**

```ts
import type { Db, ShipSpecRow } from '../../types.js';

export function setShipSpec(db: Db, row: ShipSpecRow): void {
  db.prepare(
    `INSERT INTO ship_specs (item_id, fuel_multiplier, speed_multiplier)
     VALUES (@item_id, @fuel_multiplier, @speed_multiplier)
     ON CONFLICT(item_id) DO UPDATE SET
       fuel_multiplier = excluded.fuel_multiplier, speed_multiplier = excluded.speed_multiplier`,
  ).run(row);
}

export function getShipSpec(db: Db, itemId: string): ShipSpecRow | undefined {
  return db.prepare('SELECT * FROM ship_specs WHERE item_id = ?').get(itemId) as ShipSpecRow | undefined;
}

export function listShipSpecs(db: Db): ShipSpecRow[] {
  return db.prepare('SELECT * FROM ship_specs ORDER BY item_id').all() as ShipSpecRow[];
}

export function removeShipSpec(db: Db, itemId: string): void {
  db.prepare('DELETE FROM ship_specs WHERE item_id = ?').run(itemId);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/shipSpecs.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/shipSpecs.ts src/db/repositories/shipSpecs.test.ts
git commit -m "feat: add ship specs schema, type, and repository"
```

---

### Task 2: Route charter cost + fuel-item config

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`, `src/db/repositories/transitRoutes.ts`, `src/db/repositories/config.ts`
- Test: `src/db/repositories/charterConfig.test.ts`

**Interfaces:**
- Produces: `TransitRouteRow.charter_fuel_cost?: number` (optional — column is added by migration with `DEFAULT 0`; existing route constructors don't set it, and reads coalesce with `?? 0`); `setRouteCharterFuelCost(db, routeId, cost): void`; `getFuelItemId(db): string | undefined`; `setFuelItemId(db, itemId): void`.

- [ ] **Step 1: Declare `charter_fuel_cost` in the `transit_routes` CREATE TABLE in `src/db/schema.ts`**

Add the column to the `transit_routes` table definition:
```sql
  charter_fuel_cost INTEGER NOT NULL DEFAULT 0
```

- [ ] **Step 2: Add the PRAGMA-guarded migration** alongside the other migrations in `src/db/schema.ts`

```ts
  const routeCols = (db.prepare('PRAGMA table_info(transit_routes)').all() as { name: string }[]).map((c) => c.name);
  if (!routeCols.includes('charter_fuel_cost')) db.exec('ALTER TABLE transit_routes ADD COLUMN charter_fuel_cost INTEGER NOT NULL DEFAULT 0');
```

- [ ] **Step 3: Add `charter_fuel_cost` to `TransitRouteRow` in `src/types.ts`**

Add as an OPTIONAL field (so the existing 2C `createRoute` callers, which build `TransitRouteRow` without it, still type-check; the DB always returns a number, and consumers coalesce with `?? 0`):
```ts
  charter_fuel_cost?: number;
```

- [ ] **Step 4: Write the failing test** in `src/db/repositories/charterConfig.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createRoute, getRoute, setRouteCharterFuelCost } from './transitRoutes.js';
import { getFuelItemId, setFuelItemId } from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('route charter fuel cost', () => {
  it('defaults to 0 and is set by setRouteCharterFuelCost', () => {
    const db = freshDb();
    createRoute(db, {
      id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
      flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0,
    });
    expect(getRoute(db, 'hub:dest')?.charter_fuel_cost).toBe(0);
    setRouteCharterFuelCost(db, 'hub:dest', 12);
    expect(getRoute(db, 'hub:dest')?.charter_fuel_cost).toBe(12);
  });
});

describe('fuel_item_id config', () => {
  it('is undefined until set, then readable', () => {
    const db = freshDb();
    expect(getFuelItemId(db)).toBeUndefined();
    setFuelItemId(db, 'fuel_cell');
    expect(getFuelItemId(db)).toBe('fuel_cell');
  });
});
```

- [ ] **Step 5: Run to verify it fails**

Run: `npm test -- src/db/repositories/charterConfig.test.ts`
Expected: FAIL — `setRouteCharterFuelCost`/`getFuelItemId` not exported.

- [ ] **Step 6: Implement the accessors**

In `src/db/repositories/transitRoutes.ts` add:
```ts
export function setRouteCharterFuelCost(db: Db, routeId: string, cost: number): void {
  db.prepare('UPDATE transit_routes SET charter_fuel_cost = ? WHERE id = ?').run(cost, routeId);
}
```
In `src/db/repositories/config.ts` add:
```ts
export function getFuelItemId(db: Db): string | undefined {
  return getConfig(db, 'fuel_item_id');
}
export function setFuelItemId(db: Db, itemId: string): void {
  setConfig(db, 'fuel_item_id', itemId);
}
```

- [ ] **Step 7: Run to verify it passes**

Run: `npm test -- src/db/repositories/charterConfig.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 8: Build, lint, commit**

Run: `npm run build && npm run lint` (confirms the optional `charter_fuel_cost` didn't break 2C `createRoute` callers).
```bash
git add src/db/schema.ts src/types.ts src/db/repositories/transitRoutes.ts src/db/repositories/config.ts src/db/repositories/charterConfig.test.ts
git commit -m "feat: add route charter fuel cost and fuel-item config"
```

---

### Task 3: Extract `startTransit` from `beginTransit` (behavior-preserving)

**Files:**
- Modify: `src/world/movement.ts`
- Test: `src/world/startTransit.test.ts`

**Interfaces:**
- Produces: `startTransit(deps: MovementDeps, userId: string, fromId: string | null, toId: string, method: string, durationMs: number): Promise<number>` (returns `arriveAt`; revokes the origin view, writes the transit + nulls the player location in one transaction, DMs the traveler, and schedules `completeTransit`). `beginTransit` keeps its signature and behavior, now delegating to `startTransit`.

- [ ] **Step 1: Write the failing test** in `src/world/startTransit.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { getTransit } from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { startTransit } from './movement.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'A', planet: 'P', place: 'a', name: 'A', now: 0 });
  upsertLocation(db, { id: 'B', planet: 'Q', place: 'b', name: 'B', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'A', now: 0 });
  const calls: string[] = [];
  const deps: MovementDeps = {
    db,
    now: () => 1000,
    grantView: async () => { calls.push('grant'); },
    revokeView: async (_u, c) => { calls.push(`revoke:${c}`); },
    dmUser: async () => { calls.push('dm'); },
    announce: async () => { calls.push('announce'); },
    schedule: (_u, delay) => { calls.push(`schedule:${delay}`); },
    cancel: () => { calls.push('cancel'); },
  };
  return { db, deps, calls };
}

describe('startTransit', () => {
  it('writes the transit to the destination, nulls location, schedules completion', async () => {
    const { db, deps, calls } = setup();
    const arriveAt = await startTransit(deps, 'u1', 'A', 'B', 'charter', 30000);
    expect(arriveAt).toBe(1000 + 30000);
    expect(getTransit(db, 'u1')).toMatchObject({ from_id: 'A', to_id: 'B', method: 'charter', arrive_at: 31000 });
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
    expect(calls).toContain('revoke:A');
    expect(calls).toContain('schedule:30000');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/startTransit.test.ts`
Expected: FAIL — `startTransit` is not exported.

- [ ] **Step 3: Refactor `src/world/movement.ts`**

Add the extracted `startTransit` (the `departAt`-onward block of `beginTransit`, parameterized by `fromId`/`toId`/`method`/`durationMs`):
```ts
export async function startTransit(
  deps: MovementDeps,
  userId: string,
  fromId: string | null,
  toId: string,
  method: string,
  durationMs: number,
): Promise<number> {
  const { db } = deps;
  const departAt = deps.now();
  const arriveAt = departAt + durationMs;
  if (fromId) await deps.revokeView(userId, fromId);
  db.transaction(() => {
    setPlayerLocation(db, userId, null);
    createTransit(db, { user_id: userId, from_id: fromId, to_id: toId, method, depart_at: departAt, arrive_at: arriveAt });
  })();
  await deps.dmUser(userId, `Traveling by ${method}. You will arrive in ${Math.round(durationMs / 1000)}s.`);
  deps.schedule(userId, durationMs, () => {
    void completeTransit(deps, userId);
  });
  return arriveAt;
}
```
Then replace the tail of `beginTransit` (everything from `const seconds = computeDuration(...)` to the end) with:
```ts
  const seconds = computeDuration(db, fromId, toId, method);
  const arriveAt = await startTransit(deps, userId, fromId, toId, method, seconds * 1000);
  return { ok: true, arriveAt };
}
```
(The DM wording is preserved: `Math.round(seconds*1000/1000) === seconds`. Keep all the validation above `computeDuration` unchanged.)

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/startTransit.test.ts` then the existing movement tests `npm test -- src/world/movement.test.ts` (whatever the existing movement test file is named — find it under `src/world/` and run it).
Expected: new test PASS; **existing movement/beginTransit tests still PASS** (behavior-preserving).

- [ ] **Step 5: Commit**

```bash
git add src/world/movement.ts src/world/startTransit.test.ts
git commit -m "refactor: extract startTransit from beginTransit"
```

---

### Task 4: Charter read helpers

**Files:**
- Create: `src/world/charter.ts` (read helpers this task; `beginCharter` appended in Task 5)
- Test: `src/world/charterReads.test.ts`

**Interfaces:**
- Consumes: `getPlayer` (players); `listInstances` (itemInstances); `getItemDef` (itemDefs); `getShipSpec` (shipSpecs); `listRoutesFromHub` (transitRoutes); `TransitRouteRow`/`Db`.
- Produces: `OwnedShip = { instanceId: number; itemId: string; name: string; fuelMultiplier: number; speedMultiplier: number }`; `ownedShips(db, userId): OwnedShip[]`; `charterableRoutes(db, userId): TransitRouteRow[]`; `charterCost(route: TransitRouteRow, ship: OwnedShip): { fuel: number; durationMs: number }`.

- [ ] **Step 1: Write the failing test** in `src/world/charterReads.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute, setRouteCharterFuelCost } from '../db/repositories/transitRoutes.js';
import type { TransitRouteRow } from '../types.js';
import { charterCost, charterableRoutes, ownedShips } from './charter.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'P', place: 'port', name: 'Port', now: 0 });
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.5, speed_multiplier: 0.5 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'hub', now: 0 });
  return db;
}

describe('ownedShips', () => {
  it('returns only kind=ship instances that have a ship_specs row', () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    createInstance(db, 'sword', 'player', 'u1', '[]'); // not a ship
    createInstance(db, 'scout', 'player', 'other', '[]'); // someone else's
    const ships = ownedShips(db, 'u1');
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ instanceId: shipId, itemId: 'scout', name: 'Scout', fuelMultiplier: 0.5, speedMultiplier: 0.5 });
  });
  it('excludes a kind=ship item with no ship_specs row', () => {
    const db = world();
    defineItem(db, { id: 'wreck', name: 'Wreck', description: '', rarity: 'common', value: 0, kind: 'ship', is_unique: 1, max_stack: 0 });
    createInstance(db, 'wreck', 'player', 'u1', '[]'); // ship kind but no specs
    expect(ownedShips(db, 'u1')).toHaveLength(0);
  });
});

describe('charterableRoutes', () => {
  it('lists routes departing the player current hub', () => {
    const db = world();
    createRoute(db, { id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
    createRoute(db, { id: 'far:dest', hub_location_id: 'far', dest_location_id: 'dest', vehicle_channel_id: 'veh2', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
    expect(charterableRoutes(db, 'u1').map((r) => r.id)).toEqual(['hub:dest']);
  });
});

describe('charterCost', () => {
  it('scales fuel (ceil) and duration (round) by ship multipliers', () => {
    const route = { id: 'r', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'v', flight_duration: 60000, departure_interval: 0, boarding_window: 0, next_departure_at: 0, charter_fuel_cost: 11 } as TransitRouteRow;
    const ship = { instanceId: 1, itemId: 'scout', name: 'Scout', fuelMultiplier: 0.5, speedMultiplier: 0.5 };
    expect(charterCost(route, ship)).toEqual({ fuel: 6, durationMs: 30000 }); // ceil(11×0.5)=6, round(60000×0.5)=30000
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/charterReads.test.ts`
Expected: FAIL — cannot find module `./charter.js`.

- [ ] **Step 3: Implement `src/world/charter.ts`** (read helpers)

```ts
import { getPlayer } from '../db/repositories/players.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { listRoutesFromHub } from '../db/repositories/transitRoutes.js';
import type { Db, TransitRouteRow } from '../types.js';

export interface OwnedShip {
  instanceId: number;
  itemId: string;
  name: string;
  fuelMultiplier: number;
  speedMultiplier: number;
}

export function ownedShips(db: Db, userId: string): OwnedShip[] {
  const ships: OwnedShip[] = [];
  for (const inst of listInstances(db, 'player', userId)) {
    const def = getItemDef(db, inst.item_id);
    if (!def || def.kind !== 'ship') continue;
    const spec = getShipSpec(db, inst.item_id);
    if (!spec) continue;
    ships.push({ instanceId: inst.instance_id, itemId: inst.item_id, name: def.name, fuelMultiplier: spec.fuel_multiplier, speedMultiplier: spec.speed_multiplier });
  }
  return ships;
}

export function charterableRoutes(db: Db, userId: string): TransitRouteRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  return listRoutesFromHub(db, player.current_location_id);
}

export function charterCost(route: TransitRouteRow, ship: OwnedShip): { fuel: number; durationMs: number } {
  return {
    fuel: Math.ceil((route.charter_fuel_cost ?? 0) * ship.fuelMultiplier),
    durationMs: Math.round(route.flight_duration * ship.speedMultiplier),
  };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/charterReads.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/charter.ts src/world/charterReads.test.ts
git commit -m "feat: add charter read helpers (owned ships, routes, cost)"
```

---

### Task 5: `beginCharter`

**Files:**
- Modify: `src/world/charter.ts` (append)
- Test: `src/world/charterBegin.test.ts`

**Interfaces:**
- Consumes: `getTransit` (transits); `getRoute` (transitRoutes); `getStack` (inventoryStacks); `takeItem` (inventory); `getFuelItemId` (config); `canBoardTransit` (prison); `startTransit` (movement); `MovementDeps`; `ownedShips`/`charterCost` (Task 4).
- Produces: `beginCharter(deps: MovementDeps, userId, routeId, shipInstanceId, now): Promise<{ ok: boolean; reason?: string; arriveAt?: number }>`.

- [ ] **Step 1: Write the failing test** in `src/world/charterBegin.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, getPlayer, setImprisoned } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute, setRouteCharterFuelCost } from '../db/repositories/transitRoutes.js';
import { setFuelItemId } from '../db/repositories/config.js';
import { getTransit } from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { beginCharter, ownedShips } from './charter.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'P', place: 'port', name: 'Port', now: 0 });
  upsertLocation(db, { id: 'dest', planet: 'Q', place: 'moon', name: 'Moon', now: 0 });
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1, max_stack: 0 });
  defineItem(db, { id: 'fuel', name: 'Fuel', description: '', rarity: 'common', value: 5, kind: 'fuel', is_unique: 0, max_stack: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  setFuelItemId(db, 'fuel');
  createRoute(db, { id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh', flight_duration: 60000, departure_interval: 600000, boarding_window: 60000, next_departure_at: 0 });
  setRouteCharterFuelCost(db, 'hub:dest', 10);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'hub', now: 0 });
  return db;
}
function stubDeps(db: Database.Database): MovementDeps {
  return {
    db, now: () => 1000,
    grantView: async () => {}, revokeView: async () => {}, dmUser: async () => {}, announce: async () => {},
    schedule: () => {}, cancel: () => {},
  };
}

describe('beginCharter', () => {
  it('consumes fuel and starts a transit to the route destination', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    const r = await beginCharter(stubDeps(db), 'u1', 'hub:dest', shipId, 1000);
    expect(r.ok).toBe(true);
    expect(r.arriveAt).toBe(1000 + 60000); // mult 1
    expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(15); // 25 - 10
    expect(getTransit(db, 'u1')).toMatchObject({ to_id: 'dest', method: 'charter' });
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
  });
  it('rejects with insufficient fuel and consumes nothing / starts nothing', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 3, 0); // need 10
    const r = await beginCharter(stubDeps(db), 'u1', 'hub:dest', shipId, 1000);
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(3);
    expect(getTransit(db, 'u1')).toBeUndefined();
  });
  it('rejects when the player owns no such ship', async () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    expect((await beginCharter(stubDeps(db), 'u1', 'hub:dest', 999, 1000)).ok).toBe(false);
  });
  it('rejects when not at the route hub', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    upsertLocation(db, { id: 'elsewhere', planet: 'Z', place: 'x', name: 'X', now: 0 });
    db.prepare("UPDATE players SET current_location_id = 'elsewhere' WHERE user_id = 'u1'").run();
    expect((await beginCharter(stubDeps(db), 'u1', 'hub:dest', shipId, 1000)).ok).toBe(false);
  });
  it('rejects an imprisoned player', async () => {
    const db = world();
    const shipId = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'player', id: 'u1' }, 'fuel', 25, 0);
    setImprisoned(db, 'u1', true);
    expect((await beginCharter(stubDeps(db), 'u1', 'hub:dest', shipId, 1000)).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/charterBegin.test.ts`
Expected: FAIL — `beginCharter` is not exported.

- [ ] **Step 3: Append to `src/world/charter.ts`**

Add to the import block (merge): `getTransit` from `'../db/repositories/transits.js'`; `getRoute` from `'../db/repositories/transitRoutes.js'` (merge with existing `listRoutesFromHub`); `getStack` from `'../db/repositories/inventoryStacks.js'`; `takeItem` from `'./inventory.js'`; `getFuelItemId` from `'../db/repositories/config.js'`; `canBoardTransit` from `'./prison.js'`; `startTransit` from `'./movement.js'`; add `MovementDeps` to the `'../types.js'` type import.
Append:
```ts
export async function beginCharter(
  deps: MovementDeps,
  userId: string,
  routeId: string,
  shipInstanceId: number,
  now: number,
): Promise<{ ok: boolean; reason?: string; arriveAt?: number }> {
  const { db } = deps;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'You must be at a spaceport to charter.' };
  }
  if (!canBoardTransit(db, userId)) return { ok: false, reason: "You can't charter a flight while imprisoned." };
  if (getTransit(db, userId)) return { ok: false, reason: 'You are already traveling.' };

  const route = getRoute(db, routeId);
  if (!route || route.hub_location_id !== player.current_location_id) {
    return { ok: false, reason: 'No such route departs from here.' };
  }
  const ship = ownedShips(db, userId).find((s) => s.instanceId === shipInstanceId);
  if (!ship) return { ok: false, reason: 'You do not own that ship.' };

  const cost = charterCost(route, ship);
  if (cost.fuel > 0) {
    const fuelItem = getFuelItemId(db);
    if (!fuelItem) return { ok: false, reason: 'Charter fuel is not configured.' };
    const held = getStack(db, 'player', userId, fuelItem)?.quantity ?? 0;
    if (held < cost.fuel) return { ok: false, reason: `Not enough fuel (need ${cost.fuel}).` };
    const taken = takeItem(db, { type: 'player', id: userId }, fuelItem, cost.fuel);
    if (!taken.ok) return { ok: false, reason: taken.reason ?? 'Could not consume fuel.' };
  }

  const arriveAt = await startTransit(deps, userId, player.current_location_id, route.dest_location_id, 'charter', cost.durationMs);
  return { ok: true, arriveAt };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/charterBegin.test.ts src/world/charterReads.test.ts`
Expected: PASS (begin 5 + reads 4).

- [ ] **Step 5: Commit**

```bash
git add src/world/charter.ts src/world/charterBegin.test.ts
git commit -m "feat: add beginCharter (validate, consume fuel, start transit)"
```

---

### Task 6: `/charter` command

**Files:**
- Create: `src/commands/charter.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `getLocation` (for route dest names), `ownedShips`, `charterableRoutes`, `charterCost`, `beginCharter`, `buildMovementDeps`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/charter`.

- [ ] **Step 1: Implement `src/commands/charter.ts`**

(Two-step ephemeral select: destination route, then ship if the player owns more than one. Mirror `src/commands/trade.ts`'s `awaitMessageComponent` flow and `src/commands/drop.ts`'s select style — read both first. `beginCharter` re-validates server-side. `buildMovementDeps(client, db)` is the same builder `/move` uses — confirm its path/name. No unit test, like other commands.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginCharter, charterCost, charterableRoutes, ownedShips } from '../world/charter.js';
import type { Command } from '../types.js';

const charter: Command = {
  data: new SlashCommandBuilder().setName('charter').setDescription('Charter your own ship to fly a route on demand.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a spaceport to charter.', ephemeral: true });
      return;
    }
    const routes = charterableRoutes(db, userId);
    const ships = ownedShips(db, userId);
    if (routes.length === 0) { await interaction.reply({ content: 'No routes depart from here.', ephemeral: true }); return; }
    if (ships.length === 0) { await interaction.reply({ content: 'You do not own a ship.', ephemeral: true }); return; }

    const routeSelect = new StringSelectMenuBuilder().setCustomId('charter:route').setPlaceholder('Charter to where?')
      .addOptions(routes.slice(0, 25).map((r) => ({ label: getLocation(db, r.dest_location_id)?.name ?? r.dest_location_id, value: r.id })));
    await interaction.reply({ content: 'Choose a destination:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(routeSelect)] });
    const reply = await interaction.fetchReply();
    const routePick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!routePick) { await interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await routePick.deferUpdate();
    const routeId = routePick.values[0];

    let shipId = ships[0].instanceId;
    if (ships.length > 1) {
      const shipSelect = new StringSelectMenuBuilder().setCustomId('charter:ship').setPlaceholder('Which ship?')
        .addOptions(ships.slice(0, 25).map((s) => ({ label: s.name, value: String(s.instanceId) })));
      await interaction.editReply({ content: 'Choose a ship:', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(shipSelect)] });
      const shipPick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
      if (!shipPick) { await interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {}); return; }
      await shipPick.deferUpdate();
      shipId = Number(shipPick.values[0]);
    }

    // Capture the destination + cost BEFORE the charter (afterwards the player is in transit, so charterableRoutes() is empty).
    const destRoute = routes.find((r) => r.id === routeId);
    const chosenShip = ships.find((s) => s.instanceId === shipId);
    const destName = destRoute ? getLocation(db, destRoute.dest_location_id)?.name ?? destRoute.dest_location_id : 'your destination';
    const fuel = destRoute && chosenShip ? charterCost(destRoute, chosenShip).fuel : 0;

    const result = await beginCharter(buildMovementDeps(interaction.client, db), userId, routeId, shipId, Date.now());
    let content = `Cannot charter: ${result.reason}`;
    if (result.ok) {
      const eta = result.arriveAt ? Math.round((result.arriveAt - Date.now()) / 1000) : 0;
      content = `Chartered to ${destName} — ${fuel} fuel, arriving in ~${eta}s.`;
    }
    await interaction.editReply({ content, components: [] });
  },
};

export default charter;
```
Note: after a successful charter the player is in transit, so `charterableRoutes`/`ownedShips` for the confirmation message may return empty (no location) — guard with the `route ?`/`?` fallbacks shown so the message degrades gracefully. (Capturing `route`/`ship` BEFORE `beginCharter` for the message is also fine; either works.)

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (Adjust the `buildMovementDeps` import path/interaction type if the real codebase differs — check `src/commands/move.ts`.)

- [ ] **Step 3: Commit**

```bash
git add src/commands/charter.ts
git commit -m "feat: add /charter command"
```

---

### Task 7: GM ship/charter tooling + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `setShipSpec`/`listShipSpecs` (shipSpecs); `getItemDef` (itemDefs); `setFuelItemId` (config); `getRoute`/`setRouteCharterFuelCost` (transitRoutes).

- [ ] **Step 1: Add the `ship` and `charter` groups to the `/gm` builder in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first to match the group/dispatch/reply style. Add:
```ts
    .addSubcommandGroup((g) =>
      g.setName('ship').setDescription('Starship types')
        .addSubcommand((s) => s.setName('spec').setDescription('Define a ship type’s stats')
          .addStringOption((o) => o.setName('item').setDescription('Item id (kind=ship)').setRequired(true))
          .addNumberOption((o) => o.setName('fuel-mult').setDescription('Fuel multiplier').setRequired(true))
          .addNumberOption((o) => o.setName('speed-mult').setDescription('Speed multiplier').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List ship types')))
    .addSubcommandGroup((g) =>
      g.setName('charter').setDescription('Charter fuel & costs')
        .addSubcommand((s) => s.setName('fuel-item').setDescription('Set the fuel item')
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('cost').setDescription('Set a route’s base charter fuel cost')
          .addStringOption((o) => o.setName('route').setDescription('Route id (hub:dest)').setRequired(true))
          .addIntegerOption((o) => o.setName('fuel').setDescription('Base fuel units').setRequired(true))))
```

- [ ] **Step 2: Add the dispatch branches in `src/commands/gm.ts`**

Add imports (merge where the path already exists): `import { listShipSpecs, setShipSpec } from '../db/repositories/shipSpecs.js';`; `setFuelItemId` from config.js (merge into the existing config import); `getRoute, setRouteCharterFuelCost` from transitRoutes.js (merge if already imported, e.g. for 2C `/gm transit`). `getItemDef` is already imported. Add the branches alongside the others, following the `message` pattern:
```ts
    } else if (group === 'ship') {
      if (sub === 'spec') {
        const itemId = interaction.options.getString('item', true);
        const def = getItemDef(db, itemId);
        if (!def) message = `No such item "${itemId}".`;
        else if (def.kind !== 'ship') message = 'That item is not kind=ship.';
        else {
          setShipSpec(db, { item_id: itemId, fuel_multiplier: interaction.options.getNumber('fuel-mult', true), speed_multiplier: interaction.options.getNumber('speed-mult', true) });
          message = 'Ship spec set.';
        }
      } else {
        const rows = listShipSpecs(db);
        message = rows.length ? rows.map((r) => `${r.item_id} — fuel ×${r.fuel_multiplier}, speed ×${r.speed_multiplier}`).join('\n') : 'No ship types defined.';
      }
    } else if (group === 'charter') {
      if (sub === 'fuel-item') {
        const itemId = interaction.options.getString('item', true);
        if (!getItemDef(db, itemId)) message = `No such item "${itemId}".`;
        else { setFuelItemId(db, itemId); message = 'Fuel item set.'; }
      } else {
        const routeId = interaction.options.getString('route', true);
        if (!getRoute(db, routeId)) message = `No such route "${routeId}".`;
        else { setRouteCharterFuelCost(db, routeId, interaction.options.getInteger('fuel', true)); message = 'Charter cost set.'; }
      }
    }
```

- [ ] **Step 3: Update `README.md`** — add a "Starships & Charter (Phase 3F)" section consistent with the existing per-phase sections:

```markdown
### Starships & Charter (Phase 3F)

Own a starship and carry fuel, and you don't have to wait for the scheduled shuttle. From a
spaceport, `/charter` flies your own ship along a route on demand — pick a destination (and
which ship, if you have several) and it departs immediately, burning fuel scaled by your
ship's efficiency and arriving sooner the faster your ship. The public shuttle is still free;
only flying your own ship costs fuel.

**GM setup:** define ship types with `/gm ship spec item:<id> fuel-mult:<n> speed-mult:<n>`
(the item must be `kind=ship`; `/gm ship list` shows them); set the fuel item with
`/gm charter fuel-item item:<id>`; set a route's base cost with `/gm charter cost
route:<hub:dest> fuel:<n>`. Ships and fuel are ordinary items — sell them in shops, craft
them, or trade them.
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm ship and /gm charter tooling, document starships"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/charter` and the new `/gm ship` / `/gm
charter` subcommands with Discord.

## Phase 3F acceptance

- A GM defines ship types (`/gm ship spec`), the fuel item (`/gm charter fuel-item`), and
  per-route charter costs (`/gm charter cost`).
- A player who owns a `kind='ship'` item (with specs) and enough fuel can `/charter` an
  off-world route from their hub on demand, solo; fuel scales by the ship's fuel multiplier
  and the trip is faster with a better speed multiplier.
- A charter consumes fuel and starts a per-player transit to the route's destination; arrival
  and restart-recovery reuse the existing `completeTransit`/`reconcile` (no new flight/timer
  code). Insufficient fuel / imprisoned / not-at-hub / no-ship / already-travelling are
  rejected with nothing consumed.
- Scheduled shuttles remain free. The `startTransit` extraction is behavior-preserving (existing
  movement tests pass).
- All charter logic is deterministic and unit-tested against in-memory SQLite; commands and GM
  tooling are thin adapters.
```
