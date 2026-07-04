# Movement Topology & Gated Travel — Implementation Plan (Phase 1 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace same-planet auto-adjacency with an explicit-edge travel graph where each edge declares allowed methods (walk/vehicle), per-method durations, and a flat vehicle fare.

**Architecture:** Evolve the existing `routes` table into an edge model with new columns; flip `graph.ts#getNeighbors` to explicit-open-edges only; make `computeDuration` method-aware; add fare/method validation to `movement.ts#beginTransit`; replace the `/gm route` command group with `/gm link` and add a method/fare step to `/move`. Pure-core (`src/world`, `src/db`) stays discord-free with `now`/`rng`/deps injected; discord adapters stay thin.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

**Source spec:** `docs/specs/2026-07-04-stellarmeshed-living-world-design.md` §1.

## Global Constraints

- ESM + NodeNext: every relative import MUST include the `.js` extension (e.g. `import { getRoute } from '../db/repositories/routes.js'`).
- Pure-core layering: files under `src/world/` and `src/db/` MUST NOT import `discord.js`; `now()`/`rng()` are injected, never called directly in core.
- TDD: write the failing test first, watch it fail, implement minimally, watch it pass, commit.
- Per-guild DB: repository functions take `db: Db` (already resolved per guild by the caller).
- Route pairs are stored canonically via `canonicalPair` (`src/lib/ids.ts`) — low id first.
- After each task run: `npm test`, `npm run build`, `npm run lint` — all must be green before commit.
- Method values are the exact strings `'walk'` and `'vehicle'`. The edge `methods` column is a comma-joined set, default `'walk'`.
- Config defaults: walk seconds default reuses the existing `travel_seconds` key (default **60**); `vehicle_seconds_default` (default **10**); `vehicle_fare_default` (default **25**).

---

## File map

- Modify `src/db/schema.ts` — add edge columns to `routes` + additive migration.
- Modify `src/types.ts` — extend `RouteRow`.
- Modify `src/db/repositories/config.ts` — vehicle seconds/fare default getters+setters; walk-default alias.
- Modify `src/db/repositories/routes.ts` — `upsertEdge`, `deleteEdge`, `listAllRoutes`, `edgeAllows`.
- Modify `src/world/graph.ts` — explicit-edge `getNeighbors`; method-aware `computeDuration`.
- Modify `src/world/movement.ts` — `beginTransit(deps, userId, toId, method)` with fare/method validation.
- Modify `src/commands/gm.ts` — replace `route` subcommand group with `link` (add/remove/list).
- Modify `src/commands/move.ts` — method selection + fare display.
- Modify `src/discord/locationReconcile.ts` — log planets with no edges on startup.
- Tests: `src/world/graph.test.ts`, `src/world/movement.test.ts` (or the existing beginTransit test file), `src/db/repositories/routes.test.ts`.

---

### Task 1: Edge columns on `routes` + `RouteRow` type

**Files:**
- Modify: `src/db/schema.ts:20-26` (routes CREATE), `src/db/schema.ts:252-270` (migrations)
- Modify: `src/types.ts:41-46` (RouteRow)
- Test: `src/db/repositories/routes.test.ts` (create if absent)

**Interfaces:**
- Produces: `RouteRow` now has `methods: string; walk_seconds: number | null; vehicle_seconds: number | null; vehicle_fare: number | null` in addition to `a_id, b_id, state, duration_override`.

- [ ] **Step 1: Write the failing test**

Create/extend `src/db/repositories/routes.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';

describe('routes schema', () => {
  it('has the edge columns with a walk-only default', () => {
    const db = new Database(':memory:');
    applySchema(db);
    db.prepare("INSERT INTO routes (a_id, b_id, state) VALUES ('a','b','open')").run();
    const row = db.prepare("SELECT * FROM routes WHERE a_id='a' AND b_id='b'").get() as {
      methods: string; walk_seconds: number | null; vehicle_seconds: number | null; vehicle_fare: number | null;
    };
    expect(row.methods).toBe('walk');
    expect(row.walk_seconds).toBeNull();
    expect(row.vehicle_seconds).toBeNull();
    expect(row.vehicle_fare).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/routes.test.ts`
Expected: FAIL — insert or select errors because `methods`/`walk_seconds`/… columns do not exist.

- [ ] **Step 3: Add columns + migration**

In `src/db/schema.ts`, change the `routes` table definition to:

```sql
CREATE TABLE IF NOT EXISTS routes (
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  state TEXT NOT NULL,
  duration_override INTEGER,
  methods TEXT NOT NULL DEFAULT 'walk',
  walk_seconds INTEGER,
  vehicle_seconds INTEGER,
  vehicle_fare INTEGER,
  PRIMARY KEY (a_id, b_id)
);
```

Then in `applySchema`, after the existing migrations block, add:

```ts
  // Additive migration: edge columns on routes (methods/walk/vehicle/fare).
  const routeEdgeCols = (db.prepare('PRAGMA table_info(routes)').all() as { name: string }[]).map((c) => c.name);
  if (!routeEdgeCols.includes('methods')) db.exec("ALTER TABLE routes ADD COLUMN methods TEXT NOT NULL DEFAULT 'walk'");
  if (!routeEdgeCols.includes('walk_seconds')) db.exec('ALTER TABLE routes ADD COLUMN walk_seconds INTEGER');
  if (!routeEdgeCols.includes('vehicle_seconds')) db.exec('ALTER TABLE routes ADD COLUMN vehicle_seconds INTEGER');
  if (!routeEdgeCols.includes('vehicle_fare')) db.exec('ALTER TABLE routes ADD COLUMN vehicle_fare INTEGER');
```

In `src/types.ts`, replace the `RouteRow` interface with:

```ts
export interface RouteRow {
  a_id: string;
  b_id: string;
  state: 'open' | 'cut';
  duration_override: number | null;
  methods: string;
  walk_seconds: number | null;
  vehicle_seconds: number | null;
  vehicle_fare: number | null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/routes.test.ts
git commit -m "feat(movement): add edge columns (methods/walk/vehicle/fare) to routes"
```

---

### Task 2: Vehicle-travel config defaults

**Files:**
- Modify: `src/db/repositories/config.ts` (append near `getTravelSeconds`)
- Test: `src/db/repositories/config.test.ts` (create if absent)

**Interfaces:**
- Produces:
  - `getWalkSecondsDefault(db): number` — alias of the existing `travel_seconds` key (default 60).
  - `getVehicleSecondsDefault(db): number` (default 10) / `setVehicleSecondsDefault(db, n)`.
  - `getVehicleFareDefault(db): number` (default 25) / `setVehicleFareDefault(db, n)`.

- [ ] **Step 1: Write the failing test**

Create/extend `src/db/repositories/config.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getWalkSecondsDefault,
  getVehicleSecondsDefault,
  setVehicleSecondsDefault,
  getVehicleFareDefault,
  setVehicleFareDefault,
} from './config.js';

describe('vehicle-travel config defaults', () => {
  it('returns sane defaults and persists overrides', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getWalkSecondsDefault(db)).toBe(60);
    expect(getVehicleSecondsDefault(db)).toBe(10);
    expect(getVehicleFareDefault(db)).toBe(25);
    setVehicleSecondsDefault(db, 5);
    setVehicleFareDefault(db, 40);
    expect(getVehicleSecondsDefault(db)).toBe(5);
    expect(getVehicleFareDefault(db)).toBe(40);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: FAIL — `getWalkSecondsDefault`/`getVehicleSecondsDefault`/… are not exported.

- [ ] **Step 3: Implement the getters/setters**

Append to `src/db/repositories/config.ts`:

```ts
/** Default walk time (seconds) for an edge with no explicit walk_seconds. Reuses `travel_seconds`. */
export function getWalkSecondsDefault(db: Db): number {
  return getTravelSeconds(db);
}

export function getVehicleSecondsDefault(db: Db): number {
  const v = getConfig(db, 'vehicle_seconds_default');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 10;
}
export function setVehicleSecondsDefault(db: Db, seconds: number): void {
  setConfig(db, 'vehicle_seconds_default', String(seconds));
}

export function getVehicleFareDefault(db: Db): number {
  const v = getConfig(db, 'vehicle_fare_default');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 25;
}
export function setVehicleFareDefault(db: Db, fare: number): void {
  setConfig(db, 'vehicle_fare_default', String(fare));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts
git commit -m "feat(movement): vehicle seconds/fare config defaults"
```

---

### Task 3: Edge repository functions

**Files:**
- Modify: `src/db/repositories/routes.ts`
- Test: `src/db/repositories/routes.test.ts`

**Interfaces:**
- Consumes: `RouteRow` (Task 1), `canonicalPair` (`src/lib/ids.ts`).
- Produces:
  - `upsertEdge(db, x, y, opts: { methods?: string; walkSeconds?: number | null; vehicleSeconds?: number | null; vehicleFare?: number | null }): void` — inserts/updates an `open` edge.
  - `deleteEdge(db, x, y): void`.
  - `listAllRoutes(db): RouteRow[]`.
  - `edgeAllows(edge: RouteRow | undefined, method: string): boolean`.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/routes.test.ts`:

```ts
import { upsertEdge, deleteEdge, listAllRoutes, edgeAllows, getRoute } from './routes.js';

describe('edge repository', () => {
  it('upserts, reads, lists, and deletes edges; edgeAllows honors the method set', () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertEdge(db, 'b', 'a', { methods: 'walk,vehicle', walkSeconds: 90, vehicleSeconds: 12, vehicleFare: 30 });
    const edge = getRoute(db, 'a', 'b');
    expect(edge?.state).toBe('open');
    expect(edge?.methods).toBe('walk,vehicle');
    expect(edge?.walk_seconds).toBe(90);
    expect(edge?.vehicle_seconds).toBe(12);
    expect(edge?.vehicle_fare).toBe(30);
    expect(edgeAllows(edge, 'walk')).toBe(true);
    expect(edgeAllows(edge, 'vehicle')).toBe(true);

    upsertEdge(db, 'a', 'b', { methods: 'walk' });
    expect(edgeAllows(getRoute(db, 'a', 'b'), 'vehicle')).toBe(false);

    expect(listAllRoutes(db)).toHaveLength(1);
    deleteEdge(db, 'a', 'b');
    expect(getRoute(db, 'a', 'b')).toBeUndefined();
    expect(edgeAllows(undefined, 'walk')).toBe(true); // no edge → walk is the implicit default
    expect(edgeAllows(undefined, 'vehicle')).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/routes.test.ts`
Expected: FAIL — `upsertEdge`/`deleteEdge`/`listAllRoutes`/`edgeAllows` not exported.

- [ ] **Step 3: Implement the functions**

Append to `src/db/repositories/routes.ts`:

```ts
export function upsertEdge(
  db: Db,
  x: string,
  y: string,
  opts: { methods?: string; walkSeconds?: number | null; vehicleSeconds?: number | null; vehicleFare?: number | null } = {},
): void {
  const [a, b] = canonicalPair(x, y);
  const methods = opts.methods ?? 'walk';
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override, methods, walk_seconds, vehicle_seconds, vehicle_fare)
     VALUES (?, ?, 'open', NULL, ?, ?, ?, ?)
     ON CONFLICT(a_id, b_id) DO UPDATE SET
       state = 'open',
       methods = excluded.methods,
       walk_seconds = excluded.walk_seconds,
       vehicle_seconds = excluded.vehicle_seconds,
       vehicle_fare = excluded.vehicle_fare`,
  ).run(a, b, methods, opts.walkSeconds ?? null, opts.vehicleSeconds ?? null, opts.vehicleFare ?? null);
}

export function deleteEdge(db: Db, x: string, y: string): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare('DELETE FROM routes WHERE a_id = ? AND b_id = ?').run(a, b);
}

export function listAllRoutes(db: Db): RouteRow[] {
  return db.prepare('SELECT * FROM routes').all() as RouteRow[];
}

/** Whether an edge permits a method. With no edge, only 'walk' is implied. */
export function edgeAllows(edge: RouteRow | undefined, method: string): boolean {
  const methods = (edge?.methods ?? 'walk').split(',');
  return methods.includes(method);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/routes.ts src/db/repositories/routes.test.ts
git commit -m "feat(movement): edge repository (upsert/delete/list/edgeAllows)"
```

---

### Task 4: Explicit-edge graph + method-aware duration

**Files:**
- Modify: `src/world/graph.ts`
- Test: `src/world/graph.test.ts` (rewrite the auto-adjacency expectations)

**Interfaces:**
- Consumes: `listRoutesFor`, `getRoute` (routes repo); `getWalkSecondsDefault`, `getVehicleSecondsDefault` (config); `worstMultiplier`, `locationBlocks` (weatherEffects).
- Produces:
  - `getNeighbors(db, fromId): LocationRow[]` — now **only** locations joined by an `open` edge (no same-planet auto-adjacency).
  - `computeDuration(db, fromId, toId, method?: string): number` — `method` defaults to `'walk'`; uses the edge's per-method seconds (or config default) + existing weather delay.

- [ ] **Step 1: Write the failing test**

Replace the body of `src/world/graph.test.ts` with edge-model expectations:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { getNeighbors, computeDuration } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'plaza', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  upsertLocation(db, { id: 'market', planet: 'P', place: 'market', name: 'Market', now: 0 });
  upsertLocation(db, { id: 'trail', planet: 'P', place: 'trail', name: 'Trail', now: 0 });
  return db;
}

describe('getNeighbors', () => {
  it('returns nothing without explicit edges (no same-planet auto-adjacency)', () => {
    const db = world();
    expect(getNeighbors(db, 'plaza')).toHaveLength(0);
  });

  it('returns only locations joined by an open edge', () => {
    const db = world();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle' });
    expect(getNeighbors(db, 'plaza').map((l) => l.id)).toEqual(['market']);
    expect(getNeighbors(db, 'trail')).toHaveLength(0);
  });
});

describe('computeDuration', () => {
  it('uses per-method edge seconds, falling back to config defaults', () => {
    const db = world();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', walkSeconds: 90, vehicleSeconds: 12 });
    expect(computeDuration(db, 'plaza', 'market', 'walk')).toBe(90);
    expect(computeDuration(db, 'plaza', 'market', 'vehicle')).toBe(12);
    upsertEdge(db, 'plaza', 'trail', { methods: 'walk' }); // no explicit seconds
    expect(computeDuration(db, 'plaza', 'trail', 'walk')).toBe(60); // walk default
    expect(computeDuration(db, 'plaza', 'trail')).toBe(60); // method defaults to walk
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/graph.test.ts`
Expected: FAIL — old `getNeighbors` returns same-planet neighbors; `computeDuration` ignores method and returns 0 for same-planet.

- [ ] **Step 3: Reshape graph.ts**

Replace `src/world/graph.ts` with:

```ts
import { getVehicleSecondsDefault, getWalkSecondsDefault } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getRoute, listRoutesFor } from '../db/repositories/routes.js';
import type { Db, LocationRow } from '../types.js';
import { locationBlocks, worstMultiplier } from './weatherEffects.js';

/** Active locations joined to `fromId` by an OPEN edge. Weather is ignored. */
export function getNeighbors(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];
  const neighbors = new Map<string, LocationRow>();
  for (const route of listRoutesFor(db, fromId)) {
    if (route.state !== 'open') continue;
    const otherId = route.a_id === fromId ? route.b_id : route.a_id;
    const other = getLocation(db, otherId);
    if (other && other.state === 'active') neighbors.set(other.id, other);
  }
  return [...neighbors.values()];
}

/** Active locations reachable in one hop right now (topology minus weather). */
export function getReachable(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];
  if (locationBlocks(db, fromId)) return [];
  return getNeighbors(db, fromId).filter((loc) => !locationBlocks(db, loc.id));
}

/** Seconds of flat travel delay added per +1.0 of weather multiplier (storm/rain). */
const WEATHER_DELAY_UNIT_SECONDS = 30;

/**
 * Travel time in seconds for a hop by `method` (default 'walk'). Uses the edge's
 * per-method seconds, falling back to the configured default. Adverse weather adds
 * a flat delay on top (0 in clear weather).
 */
export function computeDuration(db: Db, fromId: string, toId: string, method = 'walk'): number {
  const route = getRoute(db, fromId, toId);
  const base =
    method === 'vehicle'
      ? route?.vehicle_seconds ?? getVehicleSecondsDefault(db)
      : route?.walk_seconds ?? route?.duration_override ?? getWalkSecondsDefault(db);
  const weatherDelay = Math.round(
    WEATHER_DELAY_UNIT_SECONDS * Math.max(0, worstMultiplier(db, fromId, toId) - 1),
  );
  return base + weatherDelay;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/graph.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full suite; fix fallout in movement/map tests**

Run: `npm test`
Expected: Some existing tests that assumed same-planet auto-adjacency or instant same-planet hops now fail (e.g. `beginTransit`/`mapView` tests). For each failure, update the test to set up an explicit edge with `upsertEdge(...)` between the locations and expect the edge's duration instead of instant/auto behavior. Do not weaken assertions — re-express them in edge terms. Re-run `npm test` until green.

- [ ] **Step 6: Commit**

```bash
git add src/world/graph.ts src/world/graph.test.ts src/world/movement.test.ts src/world/mapView.test.ts
git commit -m "feat(movement): explicit-edge neighbors + method-aware duration"
```

(Adjust the `git add` list to exactly the test files you touched in Step 5.)

---

### Task 5: Method + fare in `beginTransit`

**Files:**
- Modify: `src/world/movement.ts:48-77` (`beginTransit`)
- Test: `src/world/movement.test.ts` (add a `beginTransit` describe block; create the file if absent)

**Interfaces:**
- Consumes: `getReachable`, `computeDuration` (graph); `getRoute`, `edgeAllows` (routes); `getBalance`, `addBalance` (players); `getVehicleFareDefault` (config).
- Produces: `beginTransit(deps: MovementDeps, userId: string, toId: string, method?: string): Promise<{ ok: boolean; reason?: string; arriveAt?: number; instant?: boolean; fare?: number }>` — `method` defaults to `'walk'`. On `'vehicle'`: rejects if the edge disallows vehicles or the player can't afford the fare; otherwise charges the fare and uses vehicle seconds.

- [ ] **Step 1: Write the failing test**

Add to `src/world/movement.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { createPlayer, getBalance, addBalance } from '../db/repositories/players.js';
import type { MovementDeps } from '../types.js';
import { beginTransit } from './movement.js';

function deps(db: Database.Database): MovementDeps {
  return {
    db,
    now: () => 1000,
    grantView: async () => {},
    revokeView: async () => {},
    dmUser: async () => {},
    announce: async () => {},
    schedule: () => {},
    cancel: () => {},
    refreshPresence: async () => {},
  };
}

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'plaza', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  upsertLocation(db, { id: 'market', planet: 'P', place: 'market', name: 'Market', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'plaza', now: 0 });
  return db;
}

describe('beginTransit method + fare', () => {
  it('rejects vehicle on a walk-only edge', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk', walkSeconds: 30 });
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/vehicle/i);
  });

  it('rejects vehicle the player cannot afford', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 40 });
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle'); // balance 0
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/afford|fare/i);
    expect(getBalance(db, 'u1')).toBe(0);
  });

  it('charges the fare and travels on a valid vehicle hop', async () => {
    const db = setup();
    upsertEdge(db, 'plaza', 'market', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 40 });
    addBalance(db, 'u1', 100);
    const r = await beginTransit(deps(db), 'u1', 'market', 'vehicle');
    expect(r.ok).toBe(true);
    expect(r.fare).toBe(40);
    expect(getBalance(db, 'u1')).toBe(60);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/movement.test.ts`
Expected: FAIL — `beginTransit` ignores `method`, does not validate/charge fare.

- [ ] **Step 3: Implement method + fare**

In `src/world/movement.ts`, add imports at the top:

```ts
import { getRoute, edgeAllows } from '../db/repositories/routes.js';
import { getBalance, addBalance } from '../db/repositories/players.js';
import { getVehicleFareDefault } from '../db/repositories/config.js';
```

Replace `beginTransit` with:

```ts
export async function beginTransit(
  deps: MovementDeps,
  userId: string,
  toId: string,
  method = 'walk',
): Promise<{ ok: boolean; reason?: string; arriveAt?: number; instant?: boolean; fare?: number }> {
  const { db } = deps;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') {
    return { ok: false, reason: 'You have not registered a character yet.' };
  }
  if (getTransit(db, userId)) {
    return { ok: false, reason: 'You are already traveling.' };
  }
  const fromId = player.current_location_id;
  if (!fromId) {
    return { ok: false, reason: 'You are between locations.' };
  }
  const reachable = getReachable(db, fromId).map((l) => l.id);
  if (!reachable.includes(toId)) {
    return { ok: false, reason: 'You cannot reach that place from here.' };
  }

  const edge = getRoute(db, fromId, toId);
  let fare = 0;
  if (method === 'vehicle') {
    if (!edgeAllows(edge, 'vehicle')) {
      return { ok: false, reason: 'That route does not allow vehicles.' };
    }
    fare = edge?.vehicle_fare ?? getVehicleFareDefault(db);
    if (getBalance(db, userId) < fare) {
      return { ok: false, reason: `You cannot afford the fare (${fare}).` };
    }
  }

  const seconds = computeDuration(db, fromId, toId, method);
  if (fare > 0) addBalance(db, userId, -fare);

  if (seconds <= 0) {
    await arriveInstantly(deps, userId, fromId, toId);
    return { ok: true, arriveAt: deps.now(), instant: true, fare };
  }
  const arriveAt = await startTransit(deps, userId, fromId, toId, method, seconds * 1000);
  return { ok: true, arriveAt, instant: false, fare };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/movement.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/world/movement.ts src/world/movement.test.ts
git commit -m "feat(movement): method selection + vehicle fare in beginTransit"
```

---

### Task 6: `/gm link` command (replaces `/gm route`)

**Files:**
- Modify: `src/commands/gm.ts:54` (imports), `:160-177` (route group def), `:483-488` (route handler)

**Interfaces:**
- Consumes: `upsertEdge`, `deleteEdge`, `listAllRoutes` (routes repo); `getLocation` (locations repo).
- Produces: GM subcommands `link add|remove|list`.

- [ ] **Step 1: Swap the imports**

In `src/commands/gm.ts`, replace the routes import line:

```ts
import { upsertEdge, deleteEdge, listAllRoutes } from '../db/repositories/routes.js';
```

(Remove `setRouteDuration, setRouteState` — they are no longer used.)

- [ ] **Step 2: Replace the `route` subcommand group with `link`**

Replace the `route` group builder (`.addSubcommandGroup((g) => g.setName('route')…)`, lines ~160–177) with:

```ts
    .addSubcommandGroup((g) =>
      g
        .setName('link')
        .setDescription('Travel edges between locations')
        .addSubcommand((s) =>
          s.setName('add').setDescription('Create/update a travel edge')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true))
            .addBooleanOption((o) => o.setName('vehicle').setDescription('Allow vehicles on this edge (default no)'))
            .addIntegerOption((o) => o.setName('walk').setDescription('Walk seconds (default: world default)'))
            .addIntegerOption((o) => o.setName('vehicle-seconds').setDescription('Vehicle seconds (default: world default)'))
            .addIntegerOption((o) => o.setName('fare').setDescription('Vehicle fare in credits (default: world default)')))
        .addSubcommand((s) =>
          s.setName('remove').setDescription('Delete a travel edge')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List all travel edges')),
    )
```

- [ ] **Step 3: Replace the `route` handler with a `link` handler**

Replace the `} else if (group === 'route') { … }` block (lines ~483–488) with:

```ts
    } else if (group === 'link') {
      if (sub === 'list') {
        const rows = listAllRoutes(db).filter((r) => r.state === 'open');
        const lines = rows.map((r) => {
          const an = getLocation(db, r.a_id)?.name ?? r.a_id;
          const bn = getLocation(db, r.b_id)?.name ?? r.b_id;
          return `• ${an} ↔ ${bn} — methods ${r.methods}` +
            (r.vehicle_fare != null ? ` (fare ${r.vehicle_fare})` : '');
        });
        await interaction.editReply({ content: lines.length ? lines.join('\n') : 'No travel edges yet.' });
        return;
      }
      const a = interaction.options.getChannel('a', true).id;
      const b = interaction.options.getChannel('b', true).id;
      if (sub === 'remove') {
        deleteEdge(db, a, b);
        await interaction.editReply({ content: 'Edge removed.' });
        return;
      }
      // sub === 'add'
      const vehicle = interaction.options.getBoolean('vehicle') ?? false;
      upsertEdge(db, a, b, {
        methods: vehicle ? 'walk,vehicle' : 'walk',
        walkSeconds: interaction.options.getInteger('walk'),
        vehicleSeconds: interaction.options.getInteger('vehicle-seconds'),
        vehicleFare: interaction.options.getInteger('fare'),
      });
      await interaction.editReply({ content: 'Edge saved.' });
      return;
```

Note: `getInteger('walk')` returns `number | null` — `upsertEdge` accepts `null` and falls back to defaults, so no coercion is needed.

- [ ] **Step 4: Build, lint, and manually verify**

Run: `npm run build && npm run lint`
Expected: clean (no references to the removed `setRouteState`/`setRouteDuration`).
Manual check (dev bot): `/gm link add a:#plaza b:#market vehicle:true fare:30`, then `/gm link list` shows the edge, then `/move` from the plaza reaches the market.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(movement): /gm link add/remove/list replaces /gm route"
```

---

### Task 7: `/move` method selection + fare

**Files:**
- Modify: `src/commands/move.ts`

**Interfaces:**
- Consumes: `getRoute`, `edgeAllows` (routes); `beginTransit(deps, userId, toId, method)` (movement); `getVehicleFareDefault` (config).

- [ ] **Step 1: Add method selection after the destination is chosen**

In `src/commands/move.ts`, after the destination is confirmed (inside the collector `end` handler, once `destId` is validated and before calling `beginTransit`), determine method:

```ts
        // Determine travel method: default walk; offer vehicle only if the edge allows it.
        const player2 = getPlayer(db, interaction.user.id);
        const fromId = player2?.current_location_id;
        const edge = fromId ? getRoute(db, fromId, destId) : undefined;
        let method = 'walk';
        if (edgeAllows(edge, 'vehicle')) {
          const fare = edge?.vehicle_fare ?? getVehicleFareDefault(db);
          const choice = await promptMethod(interaction, fare); // 'walk' | 'vehicle' | null
          if (choice === null) {
            await interaction.editReply({ content: 'Move cancelled.', components: [] });
            return;
          }
          method = choice;
        }
```

Add the imports at the top of the file:

```ts
import { getRoute, edgeAllows } from '../db/repositories/routes.js';
import { getVehicleFareDefault } from '../db/repositories/config.js';
import { StringSelectMenuBuilder as _Menu } from 'discord.js'; // already imported; keep single import
```

(Only add imports that are not already present — `StringSelectMenuBuilder`, `getPlayer`, `ActionRowBuilder`, and `ComponentType` are already imported.)

Then change the `beginTransit` call to pass the method:

```ts
        const result = await beginTransit(deps, interaction.user.id, destId, method);
```

And extend the success copy for vehicles:

```ts
        else if (result.instant) content = `You arrive at ${destName}.${harvestNote}`;
        else {
          const fareNote = result.fare ? ` (fare ${result.fare})` : '';
          content = `You set off for ${destName} by ${method}${fareNote}…${harvestNote}`;
        }
```

- [ ] **Step 2: Add the `promptMethod` helper**

Add near the top of `src/commands/move.ts` (module scope):

```ts
async function promptMethod(
  interaction: import('discord.js').ChatInputCommandInteraction,
  fare: number,
): Promise<'walk' | 'vehicle' | null> {
  const select = new StringSelectMenuBuilder()
    .setCustomId('move:method')
    .setPlaceholder('How do you travel?')
    .addOptions(
      { label: 'Walk (free)', value: 'walk' },
      { label: `Vehicle (${fare} cr)`, value: 'vehicle' },
    );
  await interaction.editReply({
    content: 'How do you travel?',
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
  });
  const reply = await interaction.fetchReply();
  return new Promise((resolve) => {
    const c = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });
    let picked: 'walk' | 'vehicle' | null = null;
    c.on('collect', async (i) => {
      picked = i.values[0] === 'vehicle' ? 'vehicle' : 'walk';
      await i.deferUpdate();
      c.stop('ready');
    });
    c.on('end', () => resolve(picked));
  });
}
```

- [ ] **Step 3: Build, lint, and manually verify**

Run: `npm run build && npm run lint`
Expected: clean.
Manual check (dev bot): on a walk-only edge, `/move` goes straight to walking; on a `walk,vehicle` edge, `/move` offers Walk/Vehicle, Vehicle deducts the fare and is faster; insufficient funds shows the fare rejection from `beginTransit`.

- [ ] **Step 4: Commit**

```bash
git add src/commands/move.ts
git commit -m "feat(movement): /move offers vehicle vs walk with fare"
```

---

### Task 8: Startup log for planets with no edges

**Files:**
- Modify: `src/discord/locationReconcile.ts`

**Interfaces:**
- Consumes: `listAllRoutes` (routes repo); location listing already used in this file.

- [ ] **Step 1: Add the edgeless-planet warning**

Because same-planet auto-adjacency is gone, a world upgraded from the old model will have unreachable locations until a GM adds edges. At the end of `reconcileLocations(...)` (after the existing reconcile work, using the same `db`), add:

```ts
  // Warn about planets whose active locations have no travel edges (post-migration hint).
  const edges = listAllRoutes(db).filter((r) => r.state === 'open');
  const linked = new Set<string>();
  for (const e of edges) { linked.add(e.a_id); linked.add(e.b_id); }
  const planetsWithoutEdges = new Map<string, number>();
  for (const loc of listActiveLocations(db)) {
    if (!linked.has(loc.id)) {
      planetsWithoutEdges.set(loc.planet, (planetsWithoutEdges.get(loc.planet) ?? 0) + 1);
    }
  }
  for (const [planet, count] of planetsWithoutEdges) {
    console.warn(`[locations] ${count} location(s) on planet "${planet}" have no travel edges — add them with /gm link add.`);
  }
```

Add the import (and, if `listActiveLocations` is not already imported here, import it from the locations repo; if the file uses a different active-location listing, reuse that one instead):

```ts
import { listAllRoutes } from '../db/repositories/routes.js';
```

- [ ] **Step 2: Build, lint, verify**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: start the bot against a world with unlinked locations and confirm the warning lists the right planets.

- [ ] **Step 3: Commit**

```bash
git add src/discord/locationReconcile.ts
git commit -m "feat(movement): warn on startup about locations with no travel edges"
```

---

## Self-review (completed)

- **Spec coverage (§1):** explicit-edge topology (Tasks 1,3,4,8), per-edge allowed methods (Tasks 1,3, `edgeAllows`), walk+vehicle only (Tasks 3–7), flat per-trip vehicle fare with global default + per-edge override (Tasks 2,3,5), `/gm link add|remove|list` (Task 6), `/move [method]` with rejection reasons (Tasks 5,7), config defaults `walk_seconds_default`(reuses `travel_seconds`)/`vehicle_seconds_default`/`vehicle_fare_default` (Task 2), weather delay preserved + blocked-weather blocks (Task 4), announcements/roster/discovery preserved (unchanged `startTransit`/`arriveInstantly`), migration hint for edgeless worlds (Task 8). **No gaps.**
- **Behavior-change tests:** Task 4 Step 5 explicitly rewrites the existing graph/movement/map tests that assumed same-planet auto-adjacency and instant hops — this is called out rather than left to surprise the implementer.
- **Type consistency:** `RouteRow` fields (Task 1) are used verbatim in Tasks 3–7; `beginTransit(deps,userId,toId,method?)` return shape (Task 5) matches the `/move` consumer (Task 7); `edgeAllows(edge, method)` and `upsertEdge(db,x,y,opts)` signatures are identical across repo, movement, and commands.
- **Deferred to later phases (out of scope here):** mood-factored travel, rooms lock-on-leave hook, AI-voiced announcements — each lands in its own phase's plan.

## Verification (end of phase)

- `npm test` green (including the rewritten graph/movement/map tests).
- `npm run build` and `npm run lint` clean.
- Manual dev-bot smoke: create two locations, `/gm link add` a walk+vehicle edge, confirm `/move` walks by default, offers vehicle, deducts fare, is faster; confirm a location with no edge is unreachable and the startup warning fires.
