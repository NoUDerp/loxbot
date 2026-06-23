# Off-world Transit System (Phase 2C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add scheduled group flights to loxbot — per-route vehicle channels that board players at a hub, seal them in for a timed flight (roleplay en route), and move them to the destination on arrival — perpetual timetable, silent when empty, restart-safe.

**Architecture:** A pure flight state machine (`world/transit.ts`) driven by an injected `TransitDeps` (db, now, grant/revoke view, announce), unit-tested against in-memory SQLite — same pattern as `movement`/`weather`. A single restart-safe tick + `ready` reconcile rebuild all timers from persisted timestamps. Thin Discord adapters for `/board` and `/gm transit`.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` modules must NOT import discord.js. Time is injected (`now: number` via deps) — no `Date.now()`/`Math.random()` in pure modules.
- Location ids ARE channel ids (a location is a Discord channel). The **vehicle channel** is a separate channel id stored on the route.
- One vehicle channel **per route**; perpetual schedule; **silent no-op when nobody boarded**. Constraint enforced at route creation: `departure_interval > flight_duration + boarding_window`.
- In-flight passengers have `current_location_id = NULL` and a per-user overwrite on the vehicle channel. The vehicle is NOT a world location (stays out of `/map`/`getNeighbors`/discovery).
- `flights.kind` defaults to `'scheduled'` and is the reserved seam for a Phase 3 `'charter'` departure — this slice never references ships or fuel. **Scheduled flights are always free (no fuel cost), ever** — fuel is consumed only by the future charter (own-ship, on-demand) departure in Phase 3. Nothing fuel-related belongs in this slice.
- Transit time units: all stored timestamps AND durations are **milliseconds**; the GM enters seconds and the `/gm transit add` command converts with `* 1000`. `transit.ts` does plain ms math; `deps.now()` is `Date.now()`.
- DB-before-Discord ordering per passenger; per-passenger and per-route side effects are isolated (try/catch) so one failure can't strand others. SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/repositories/
    transitRoutes.ts   (new) route definitions + per-route schedule state
    flights.ts         (new) active flight per route + passenger manifest
  world/
    transit.ts         (new) pure state machine: boardFlight, tickTransit, reconcileTransit, helpers
    movement.ts        (unchanged — /move rejection handled in the command)
    mapView.ts         (modify) aboard-flight status in buildMapModel
  discord/
    transitDeps.ts     (new) buildTransitDeps(client, db): TransitDeps
  commands/
    board.ts           (new) /board (select-menu for multi-route hubs)
    move.ts            (modify) reject with a flight-specific message when aboard
    gm.ts              (modify) /gm transit route add|remove|list|depart
  events/
    ready.ts           (modify) reconcileTransit + start the transit tick
  db/schema.ts         (modify) transit_routes, flights, flight_passengers tables
  types.ts             (modify) TransitRouteRow, FlightRow, TransitDeps
README.md             (modify) Transit section
```

---

### Task 1: Transit routes repository

**Files:**
- Modify: `src/db/schema.ts`
- Create: `src/db/repositories/transitRoutes.ts`
- Test: `src/db/repositories/transitRoutes.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `TransitRouteRow { id, hub_location_id, dest_location_id, vehicle_channel_id, flight_duration, departure_interval, boarding_window, next_departure_at }`; `createRoute(db, row)` (upsert by id), `getRoute(db, id)`, `listRoutes(db)`, `listRoutesFromHub(db, hubId)`, `removeRoute(db, id)`, `setNextDeparture(db, id, ts)`.

- [ ] **Step 1: Add the table to `src/db/schema.ts`**

Append to the `SCHEMA` string:
```sql
CREATE TABLE IF NOT EXISTS transit_routes (
  id TEXT PRIMARY KEY,
  hub_location_id TEXT NOT NULL,
  dest_location_id TEXT NOT NULL,
  vehicle_channel_id TEXT NOT NULL,
  flight_duration INTEGER NOT NULL,
  departure_interval INTEGER NOT NULL,
  boarding_window INTEGER NOT NULL,
  next_departure_at INTEGER NOT NULL
);
```

- [ ] **Step 2: Add `TransitRouteRow` to `src/types.ts`** (keep imports at top)

```ts
export interface TransitRouteRow {
  id: string;
  hub_location_id: string;
  dest_location_id: string;
  vehicle_channel_id: string;
  flight_duration: number;
  departure_interval: number;
  boarding_window: number;
  next_departure_at: number;
}
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/transitRoutes.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createRoute, getRoute, listRoutes, listRoutesFromHub, removeRoute, setNextDeparture } from './transitRoutes.js';
import type { TransitRouteRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const route: TransitRouteRow = {
  id: 'hub1:dest1', hub_location_id: 'hub1', dest_location_id: 'dest1', vehicle_channel_id: 'veh1',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

describe('transitRoutes repo', () => {
  it('creates, reads, and lists routes', () => {
    const db = freshDb();
    createRoute(db, route);
    expect(getRoute(db, 'hub1:dest1')).toMatchObject({ hub_location_id: 'hub1', flight_duration: 60 });
    expect(listRoutes(db)).toHaveLength(1);
  });
  it('lists routes from a hub', () => {
    const db = freshDb();
    createRoute(db, route);
    createRoute(db, { ...route, id: 'hub1:dest2', dest_location_id: 'dest2' });
    createRoute(db, { ...route, id: 'hub2:dest1', hub_location_id: 'hub2' });
    expect(listRoutesFromHub(db, 'hub1').map((r) => r.id).sort()).toEqual(['hub1:dest1', 'hub1:dest2']);
  });
  it('upserts on create and advances next_departure_at', () => {
    const db = freshDb();
    createRoute(db, route);
    setNextDeparture(db, 'hub1:dest1', 1300);
    expect(getRoute(db, 'hub1:dest1')?.next_departure_at).toBe(1300);
    createRoute(db, { ...route, flight_duration: 90 });
    expect(getRoute(db, 'hub1:dest1')?.flight_duration).toBe(90);
    expect(listRoutes(db)).toHaveLength(1);
  });
  it('removes a route', () => {
    const db = freshDb();
    createRoute(db, route);
    removeRoute(db, 'hub1:dest1');
    expect(getRoute(db, 'hub1:dest1')).toBeUndefined();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/transitRoutes.test.ts`
Expected: FAIL — cannot find module `./transitRoutes.js`.

- [ ] **Step 5: Implement `src/db/repositories/transitRoutes.ts`**

```ts
import type { Db, TransitRouteRow } from '../../types.js';

export function createRoute(db: Db, row: TransitRouteRow): void {
  db.prepare(
    `INSERT INTO transit_routes
       (id, hub_location_id, dest_location_id, vehicle_channel_id, flight_duration, departure_interval, boarding_window, next_departure_at)
     VALUES (@id, @hub_location_id, @dest_location_id, @vehicle_channel_id, @flight_duration, @departure_interval, @boarding_window, @next_departure_at)
     ON CONFLICT(id) DO UPDATE SET
       hub_location_id = excluded.hub_location_id,
       dest_location_id = excluded.dest_location_id,
       vehicle_channel_id = excluded.vehicle_channel_id,
       flight_duration = excluded.flight_duration,
       departure_interval = excluded.departure_interval,
       boarding_window = excluded.boarding_window,
       next_departure_at = excluded.next_departure_at`,
  ).run(row);
}

export function getRoute(db: Db, id: string): TransitRouteRow | undefined {
  return db.prepare('SELECT * FROM transit_routes WHERE id = ?').get(id) as TransitRouteRow | undefined;
}

export function listRoutes(db: Db): TransitRouteRow[] {
  return db.prepare('SELECT * FROM transit_routes').all() as TransitRouteRow[];
}

export function listRoutesFromHub(db: Db, hubId: string): TransitRouteRow[] {
  return db.prepare('SELECT * FROM transit_routes WHERE hub_location_id = ?').all(hubId) as TransitRouteRow[];
}

export function removeRoute(db: Db, id: string): void {
  db.prepare('DELETE FROM transit_routes WHERE id = ?').run(id);
}

export function setNextDeparture(db: Db, id: string, ts: number): void {
  db.prepare('UPDATE transit_routes SET next_departure_at = ? WHERE id = ?').run(ts, id);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/transitRoutes.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/db/repositories/transitRoutes.ts src/db/repositories/transitRoutes.test.ts src/types.ts
git commit -m "feat: add transit routes repository and table"
```

---

### Task 2: Flights repository (active flight + passenger manifest)

**Files:**
- Modify: `src/db/schema.ts`
- Create: `src/db/repositories/flights.ts`
- Test: `src/db/repositories/flights.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `FlightRow { route_id, kind, phase: 'boarding' | 'in_flight', depart_at, arrive_at }`; `createFlight(db, row)` (upsert by route_id), `getFlight(db, routeId)`, `setFlightPhase(db, routeId, phase)`, `deleteFlight(db, routeId)`, `listFlights(db)`, `addPassenger(db, routeId, userId)` (idempotent), `removePassenger(db, routeId, userId)`, `listPassengers(db, routeId): string[]`, `clearPassengers(db, routeId)`, `findPassengerRoute(db, userId): string | null`.

- [ ] **Step 1: Add the tables to `src/db/schema.ts`**

Append to the `SCHEMA` string:
```sql
CREATE TABLE IF NOT EXISTS flights (
  route_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'scheduled',
  phase TEXT NOT NULL,
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS flight_passengers (
  route_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (route_id, user_id)
);
```

- [ ] **Step 2: Add `FlightRow` to `src/types.ts`**

```ts
export interface FlightRow {
  route_id: string;
  kind: string;
  phase: 'boarding' | 'in_flight';
  depart_at: number;
  arrive_at: number;
}
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/flights.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  addPassenger, clearPassengers, createFlight, deleteFlight, findPassengerRoute,
  getFlight, listFlights, listPassengers, removePassenger, setFlightPhase,
} from './flights.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const flight = { route_id: 'r1', kind: 'scheduled', phase: 'boarding' as const, depart_at: 1000, arrive_at: 1060 };

describe('flights repo', () => {
  it('creates, reads, phases, and deletes a flight', () => {
    const db = freshDb();
    createFlight(db, flight);
    expect(getFlight(db, 'r1')).toMatchObject({ phase: 'boarding', depart_at: 1000 });
    setFlightPhase(db, 'r1', 'in_flight');
    expect(getFlight(db, 'r1')?.phase).toBe('in_flight');
    expect(listFlights(db)).toHaveLength(1);
    deleteFlight(db, 'r1');
    expect(getFlight(db, 'r1')).toBeUndefined();
  });
  it('manages a passenger manifest idempotently', () => {
    const db = freshDb();
    addPassenger(db, 'r1', 'u1');
    addPassenger(db, 'r1', 'u1');
    addPassenger(db, 'r1', 'u2');
    expect(listPassengers(db, 'r1').sort()).toEqual(['u1', 'u2']);
    removePassenger(db, 'r1', 'u1');
    expect(listPassengers(db, 'r1')).toEqual(['u2']);
    clearPassengers(db, 'r1');
    expect(listPassengers(db, 'r1')).toEqual([]);
  });
  it('findPassengerRoute returns the route a user is on, or null', () => {
    const db = freshDb();
    addPassenger(db, 'r1', 'u1');
    expect(findPassengerRoute(db, 'u1')).toBe('r1');
    expect(findPassengerRoute(db, 'nobody')).toBeNull();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/flights.test.ts`
Expected: FAIL — cannot find module `./flights.js`.

- [ ] **Step 5: Implement `src/db/repositories/flights.ts`**

```ts
import type { Db, FlightRow } from '../../types.js';

export function createFlight(db: Db, row: FlightRow): void {
  db.prepare(
    `INSERT INTO flights (route_id, kind, phase, depart_at, arrive_at)
     VALUES (@route_id, @kind, @phase, @depart_at, @arrive_at)
     ON CONFLICT(route_id) DO UPDATE SET
       kind = excluded.kind, phase = excluded.phase,
       depart_at = excluded.depart_at, arrive_at = excluded.arrive_at`,
  ).run(row);
}

export function getFlight(db: Db, routeId: string): FlightRow | undefined {
  return db.prepare('SELECT * FROM flights WHERE route_id = ?').get(routeId) as FlightRow | undefined;
}

export function setFlightPhase(db: Db, routeId: string, phase: FlightRow['phase']): void {
  db.prepare('UPDATE flights SET phase = ? WHERE route_id = ?').run(phase, routeId);
}

export function deleteFlight(db: Db, routeId: string): void {
  db.prepare('DELETE FROM flights WHERE route_id = ?').run(routeId);
}

export function listFlights(db: Db): FlightRow[] {
  return db.prepare('SELECT * FROM flights').all() as FlightRow[];
}

export function addPassenger(db: Db, routeId: string, userId: string): void {
  db.prepare(
    'INSERT INTO flight_passengers (route_id, user_id) VALUES (?, ?) ON CONFLICT(route_id, user_id) DO NOTHING',
  ).run(routeId, userId);
}

export function removePassenger(db: Db, routeId: string, userId: string): void {
  db.prepare('DELETE FROM flight_passengers WHERE route_id = ? AND user_id = ?').run(routeId, userId);
}

export function listPassengers(db: Db, routeId: string): string[] {
  return db
    .prepare('SELECT user_id FROM flight_passengers WHERE route_id = ?')
    .all(routeId)
    .map((r) => (r as { user_id: string }).user_id);
}

export function clearPassengers(db: Db, routeId: string): void {
  db.prepare('DELETE FROM flight_passengers WHERE route_id = ?').run(routeId);
}

export function findPassengerRoute(db: Db, userId: string): string | null {
  const row = db.prepare('SELECT route_id FROM flight_passengers WHERE user_id = ?').get(userId) as
    | { route_id: string }
    | undefined;
  return row?.route_id ?? null;
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/flights.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/db/repositories/flights.ts src/db/repositories/flights.test.ts src/types.ts
git commit -m "feat: add flights repository (active flight + manifest)"
```

---

### Task 3: Transit boarding + helpers

**Files:**
- Create: `src/world/transit.ts` (boarding + helpers this task; tick/reconcile added in Tasks 4–5)
- Test: `src/world/transitBoarding.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: transitRoutes + flights repos; `getPlayer` (players repo).
- Produces: in `src/types.ts`, `TransitDeps`:
  ```ts
  export interface TransitDeps {
    db: Db;
    now(): number;
    grantView(userId: string, channelId: string): Promise<void>;
    revokeView(userId: string, channelId: string): Promise<void>;
    announce(channelId: string, message: string): Promise<void>;
  }
  ```
  and in `transit.ts`: `routesFromHub(db, hubId): TransitRouteRow[]`, `boardingFlightForRoute(db, routeId): FlightRow | undefined` (the flight only if phase==='boarding'), `aboardFlight(db, userId): { route: TransitRouteRow; flight: FlightRow } | null` (the in_flight route the user is on, else null), `boardFlight(db, userId, routeId): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Add `TransitDeps` to `src/types.ts`** (exact block above; keep imports at top).

- [ ] **Step 2: Write the failing test** in `src/world/transitBoarding.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { createFlight, listPassengers } from '../db/repositories/flights.js';
import { aboardFlight, boardFlight, boardingFlightForRoute, routesFromHub } from './transit.js';
import type { TransitRouteRow } from '../types.js';

const route: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, route);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'hub', now: 1 });
  return db;
}

describe('boardFlight', () => {
  it('rejects when there is no boarding flight open', () => {
    const db = world();
    const res = boardFlight(db, 'u1', 'hub:dest');
    expect(res.ok).toBe(false);
  });
  it('rejects a player not at the hub', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'elsewhere', now: 1 });
    expect(boardFlight(db, 'u2', 'hub:dest').ok).toBe(false);
  });
  it('boards a hub player during the boarding window', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    expect(boardFlight(db, 'u1', 'hub:dest').ok).toBe(true);
    expect(listPassengers(db, 'hub:dest')).toEqual(['u1']);
  });
  it('rejects boarding a second flight while already manifested', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    boardFlight(db, 'u1', 'hub:dest');
    expect(boardFlight(db, 'u1', 'hub:dest').ok).toBe(false);
  });
});

describe('helpers', () => {
  it('routesFromHub lists routes departing a hub', () => {
    const db = world();
    expect(routesFromHub(db, 'hub').map((r) => r.id)).toEqual(['hub:dest']);
  });
  it('boardingFlightForRoute returns only boarding-phase flights', () => {
    const db = world();
    expect(boardingFlightForRoute(db, 'hub:dest')).toBeUndefined();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    expect(boardingFlightForRoute(db, 'hub:dest')).toBeUndefined();
  });
  it('aboardFlight returns the in-flight route a passenger is on', () => {
    const db = world();
    createFlight(db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    const { addPassenger } = require('../db/repositories/flights.js');
    addPassenger(db, 'hub:dest', 'u1');
    expect(aboardFlight(db, 'u1')?.route.id).toBe('hub:dest');
    expect(aboardFlight(db, 'nobody')).toBeNull();
  });
});
```

> The `require(...)` in the last test keeps the import list minimal; if your lint config forbids `require`, import `addPassenger` at the top instead.

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/transitBoarding.test.ts`
Expected: FAIL — cannot find module `./transit.js`.

- [ ] **Step 4: Implement `src/world/transit.ts`** (boarding + helpers only)

```ts
import { getPlayer } from '../db/repositories/players.js';
import {
  addPassenger, findPassengerRoute, getFlight,
} from '../db/repositories/flights.js';
import { getRoute, listRoutesFromHub } from '../db/repositories/transitRoutes.js';
import type { Db, FlightRow, TransitRouteRow } from '../types.js';

export function routesFromHub(db: Db, hubId: string): TransitRouteRow[] {
  return listRoutesFromHub(db, hubId);
}

export function boardingFlightForRoute(db: Db, routeId: string): FlightRow | undefined {
  const flight = getFlight(db, routeId);
  return flight && flight.phase === 'boarding' ? flight : undefined;
}

export function aboardFlight(db: Db, userId: string): { route: TransitRouteRow; flight: FlightRow } | null {
  const routeId = findPassengerRoute(db, userId);
  if (!routeId) return null;
  const flight = getFlight(db, routeId);
  const route = getRoute(db, routeId);
  if (!flight || !route || flight.phase !== 'in_flight') return null;
  return { route, flight };
}

export function boardFlight(db: Db, userId: string, routeId: string): { ok: boolean; reason?: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, reason: 'No such route.' };
  if (!boardingFlightForRoute(db, routeId)) {
    return { ok: false, reason: 'Boarding is not open for that flight right now.' };
  }
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || player.current_location_id !== route.hub_location_id) {
    return { ok: false, reason: 'You must be at the departure hub to board.' };
  }
  if (findPassengerRoute(db, userId)) {
    return { ok: false, reason: 'You are already booked on a flight.' };
  }
  addPassenger(db, routeId, userId);
  return { ok: true };
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/transitBoarding.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Commit**

```bash
git add src/world/transit.ts src/world/transitBoarding.test.ts src/types.ts
git commit -m "feat: add transit boarding and helpers"
```

---

### Task 4: Transit tick (boarding-open → depart → arrive)

**Files:**
- Modify: `src/world/transit.ts` (add the tick state machine)
- Test: `src/world/transitTick.test.ts`

**Interfaces:**
- Consumes: transitRoutes + flights repos; `getPlayer`, `setPlayerLocation`, `listActivePlayersAt` (players repo); `TransitDeps`.
- Produces: `tickTransit(deps): Promise<void>` — for each route, drives the lifecycle off `deps.now()` vs persisted timestamps.

- [ ] **Step 1: Write the failing test** in `src/world/transitTick.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { createRoute, getRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, getFlight, listPassengers } from '../db/repositories/flights.js';
import type { TransitDeps, TransitRouteRow } from '../types.js';
import { boardFlight, tickTransit } from './transit.js';

const route: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

function makeDeps(now: number): TransitDeps & { calls: string[] } {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, route);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'hub', now: 1 });
  const calls: string[] = [];
  let current = now;
  return {
    db, calls,
    now: () => current,
    grantView: vi.fn(async (u, c) => void calls.push(`grant:${u}:${c}`)),
    revokeView: vi.fn(async (u, c) => void calls.push(`revoke:${u}:${c}`)),
    announce: vi.fn(async (c) => void calls.push(`announce:${c}`)),
    // helper to advance the clock between ticks in tests:
    _set: (t: number) => { current = t; },
  } as never;
}

describe('tickTransit', () => {
  it('opens boarding when within the boarding window', async () => {
    const deps = makeDeps(1000 - 30); // boarding opens at next_departure_at - boarding_window = 970
    await tickTransit(deps);
    expect(getFlight(deps.db, 'hub:dest')?.phase).toBe('boarding');
  });

  it('departs boarded hub players into the vehicle and advances the schedule', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);                 // boarding opens
    boardFlight(deps.db, 'u1', 'hub:dest');  // u1 boards
    (deps as never as { _set: (t: number) => void })._set(1000); // departure time
    await tickTransit(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBeNull();
    expect(getFlight(deps.db, 'hub:dest')?.phase).toBe('in_flight');
    expect(deps.calls).toContain('revoke:u1:hub');   // left the hub
    expect(deps.calls).toContain('grant:u1:veh');     // aboard the vehicle
    expect(getRoute(deps.db, 'hub:dest')?.next_departure_at).toBe(1300); // +interval
  });

  it('drops a manifested player who left the hub before departure', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub:dest');
    setPlayerLocation(deps.db, 'u1', 'elsewhere'); // wandered off
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(listPassengers(deps.db, 'hub:dest')).toEqual([]); // dropped, did not fly
  });

  it('is a silent no-op when nobody boarded (still advances schedule, clears flight)', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);             // boarding opens, nobody boards
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(getFlight(deps.db, 'hub:dest')).toBeUndefined();
    expect(getRoute(deps.db, 'hub:dest')?.next_departure_at).toBe(1300);
    expect(deps.calls).not.toContain('announce:veh');
  });

  it('arrives passengers at the destination and revokes the vehicle', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub:dest');
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);             // depart
    (deps as never as { _set: (t: number) => void })._set(1060); // arrive_at
    await tickTransit(deps);             // arrive
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest');
    expect(getFlight(deps.db, 'hub:dest')).toBeUndefined();
    expect(deps.calls).toContain('grant:u1:dest');
    expect(deps.calls).toContain('revoke:u1:veh');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/transitTick.test.ts`
Expected: FAIL — `tickTransit` is not exported.

- [ ] **Step 3: Append the tick to `src/world/transit.ts`**

Add imports at the top (merge with existing import lines; do not duplicate):
```ts
import { getPlayer, listActivePlayersAt, setPlayerLocation } from '../db/repositories/players.js';
import {
  addPassenger, clearPassengers, createFlight, deleteFlight, findPassengerRoute,
  getFlight, listPassengers, removePassenger, setFlightPhase,
} from '../db/repositories/flights.js';
import { getRoute, listRoutes, listRoutesFromHub, setNextDeparture } from '../db/repositories/transitRoutes.js';
import type { Db, FlightRow, TransitDeps, TransitRouteRow } from '../types.js';
```

Append:
```ts
async function departFlight(deps: TransitDeps, route: TransitRouteRow, flight: FlightRow): Promise<void> {
  const { db } = deps;
  const boarded = listPassengers(db, route.id).filter(
    (u) => getPlayer(db, u)?.current_location_id === route.hub_location_id,
  );
  // drop anyone who wandered off
  for (const u of listPassengers(db, route.id)) {
    if (!boarded.includes(u)) removePassenger(db, route.id, u);
  }
  for (const u of boarded) {
    setPlayerLocation(db, u, null);
    try {
      await deps.revokeView(u, route.hub_location_id);
      await deps.grantView(u, route.vehicle_channel_id);
    } catch (error) {
      console.error(`transit depart side-effect failed for ${u}:`, error);
    }
  }
  setNextDeparture(db, route.id, flight.depart_at + route.departure_interval);
  if (boarded.length === 0) {
    deleteFlight(db, route.id);
    return;
  }
  setFlightPhase(db, route.id, 'in_flight');
  try {
    await deps.announce(route.vehicle_channel_id, `Departing — arriving in ${route.flight_duration}s.`);
  } catch (error) {
    console.error(`transit depart announce failed for ${route.id}:`, error);
  }
}

async function arriveFlight(deps: TransitDeps, route: TransitRouteRow): Promise<void> {
  const { db } = deps;
  const passengers = listPassengers(db, route.id);
  for (const u of passengers) {
    setPlayerLocation(db, u, route.dest_location_id);
    try {
      await deps.grantView(u, route.dest_location_id);
      await deps.revokeView(u, route.vehicle_channel_id);
    } catch (error) {
      console.error(`transit arrive side-effect failed for ${u}:`, error);
    }
  }
  if (passengers.length > 0) {
    try {
      await deps.announce(route.dest_location_id, 'A shuttle arrives. Passengers disembark.');
    } catch (error) {
      console.error(`transit arrive announce failed for ${route.id}:`, error);
    }
  }
  clearPassengers(db, route.id);
  deleteFlight(db, route.id);
}

/** Process one lifecycle step for a single route. */
async function tickRoute(deps: TransitDeps, route: TransitRouteRow): Promise<void> {
  const now = deps.now();
  const flight = getFlight(deps.db, route.id);
  if (!flight) {
    if (now >= route.next_departure_at - route.boarding_window) {
      createFlight(deps.db, {
        route_id: route.id, kind: 'scheduled', phase: 'boarding',
        depart_at: route.next_departure_at, arrive_at: route.next_departure_at + route.flight_duration,
      });
      if (listActivePlayersAt(deps.db, route.hub_location_id).length > 0) {
        try {
          await deps.announce(route.hub_location_id, 'A shuttle is boarding now — use /board.');
        } catch (error) {
          console.error(`transit boarding announce failed for ${route.id}:`, error);
        }
      }
    }
    return;
  }
  if (flight.phase === 'boarding' && now >= flight.depart_at) {
    await departFlight(deps, route, flight);
  } else if (flight.phase === 'in_flight' && now >= flight.arrive_at) {
    await arriveFlight(deps, route);
  }
}

/** One interval step: advance every route's flight lifecycle. */
export async function tickTransit(deps: TransitDeps): Promise<void> {
  for (const route of listRoutes(deps.db)) {
    try {
      await tickRoute(deps, route);
    } catch (error) {
      console.error(`transit tick failed for route ${route.id}:`, error);
    }
  }
}
```

(Remove the now-duplicated imports from Task 3 — `transit.ts` should have a single import block. The Task 3 `boardFlight`/helpers keep working with the merged imports.)

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/transitTick.test.ts src/world/transitBoarding.test.ts`
Expected: PASS (tick 5 + boarding 7).

- [ ] **Step 5: Commit**

```bash
git add src/world/transit.ts src/world/transitTick.test.ts
git commit -m "feat: add transit tick lifecycle (board-open, depart, arrive)"
```

---

### Task 5: Transit restart reconciliation

**Files:**
- Modify: `src/world/transit.ts` (add reconcile)
- Test: `src/world/transitReconcile.test.ts`

**Interfaces:**
- Consumes: same as Task 4.
- Produces: `reconcileTransit(deps): Promise<void>` — on startup, complete overdue transitions and roll each schedule forward to the next future departure.

- [ ] **Step 1: Write the failing test** in `src/world/transitReconcile.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { createRoute, getRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight, getFlight } from '../db/repositories/flights.js';
import type { TransitDeps, TransitRouteRow } from '../types.js';
import { reconcileTransit } from './transit.js';

const route: TransitRouteRow = {
  id: 'hub:dest', hub_location_id: 'hub', dest_location_id: 'dest', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};

function makeDeps(now: number): TransitDeps {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, route);
  return {
    db,
    now: () => now,
    grantView: vi.fn(async () => {}),
    revokeView: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
  };
}

describe('reconcileTransit', () => {
  it('completes an in-flight flight whose arrival passed during downtime', async () => {
    const deps = makeDeps(5000);
    createPlayer(deps.db, { userId: 'u1', characterName: 'L', species: 's', locationId: null, now: 1 });
    createFlight(deps.db, { route_id: 'hub:dest', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    addPassenger(deps.db, 'hub:dest', 'u1');
    await reconcileTransit(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest');
    expect(getFlight(deps.db, 'hub:dest')).toBeUndefined();
  });

  it('rolls next_departure_at forward to the future, skipping missed empty departures', async () => {
    const deps = makeDeps(5000); // route.next_departure_at = 1000, interval 300
    await reconcileTransit(deps);
    const next = getRoute(deps.db, 'hub:dest')!.next_departure_at;
    expect(next).toBeGreaterThan(5000);
    expect((next - 1000) % 300).toBe(0); // advanced by whole intervals
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/transitReconcile.test.ts`
Expected: FAIL — `reconcileTransit` is not exported.

- [ ] **Step 3: Append reconcile to `src/world/transit.ts`**

```ts
/** Startup recovery: finish overdue flights and roll schedules into the future. */
export async function reconcileTransit(deps: TransitDeps): Promise<void> {
  const now = deps.now();
  for (const route of listRoutes(deps.db)) {
    try {
      const flight = getFlight(deps.db, route.id);
      if (flight) {
        if (flight.phase === 'boarding' && now >= flight.depart_at) {
          await departFlight(deps, route, flight);
        }
        // re-read: departFlight may have cleared (empty) or set in_flight
        const after = getFlight(deps.db, route.id);
        if (after && after.phase === 'in_flight' && now >= after.arrive_at) {
          await arriveFlight(deps, route);
        }
      }
      // roll the schedule forward past any fully-missed departures
      let next = getRoute(deps.db, route.id)!.next_departure_at;
      if (!getFlight(deps.db, route.id)) {
        while (next <= now) next += route.departure_interval;
        setNextDeparture(deps.db, route.id, next);
      }
    } catch (error) {
      console.error(`transit reconcile failed for route ${route.id}:`, error);
    }
  }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/transitReconcile.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/transit.ts src/world/transitReconcile.test.ts
git commit -m "feat: add transit restart reconciliation"
```

---

### Task 6: Transit deps builder (Discord adapter)

**Files:**
- Create: `src/discord/transitDeps.ts`
- Test: `src/discord/transitDeps.test.ts`

**Interfaces:**
- Consumes: discord.js `Client`, `makeVisibilityFns` (visibility adapter), `TransitDeps`.
- Produces: `buildTransitDeps(client, db): TransitDeps` — `now: Date.now`, `grantView`/`revokeView` via `makeVisibilityFns`, `announce` via channel fetch + send (isSendable guard, swallow failures).

- [ ] **Step 1: Write the failing test** in `src/discord/transitDeps.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildTransitDeps } from './transitDeps.js';

function fakeClient() {
  return { channels: { fetch: vi.fn(async () => null) } } as never;
}

describe('buildTransitDeps', () => {
  it('exposes now and discord-effect functions that no-op safely on missing channels', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const deps = buildTransitDeps(fakeClient(), db);
    expect(typeof deps.now()).toBe('number');
    await expect(deps.announce('missing', 'hi')).resolves.toBeUndefined();
    await expect(deps.grantView('u1', 'missing')).resolves.toBeUndefined();
    await expect(deps.revokeView('u1', 'missing')).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/discord/transitDeps.test.ts`
Expected: FAIL — cannot find module `./transitDeps.js`.

- [ ] **Step 3: Implement `src/discord/transitDeps.ts`**

```ts
import type { Client } from 'discord.js';
import type { Db, TransitDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';

export function buildTransitDeps(client: Client, db: Db): TransitDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await channel.send(message).catch(() => {});
      }
    },
  };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/discord/transitDeps.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/discord/transitDeps.ts src/discord/transitDeps.test.ts
git commit -m "feat: add transit deps builder"
```

---

### Task 7: /board command

**Files:**
- Create: `src/commands/board.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `routesFromHub`, `boardingFlightForRoute`, `boardFlight`, `getRoute`, discord.js components.
- Produces: default-export `Command` for `/board`.

- [ ] **Step 1: Implement `src/commands/board.ts`**

(Thin Discord adapter over the tested `boardFlight`/helpers — verified by build + manual test, like the project's other command handlers. No unit test file.)

```ts
import {
  ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { boardFlight, boardingFlightForRoute, routesFromHub } from '../world/transit.js';
import type { Command } from '../types.js';

const board: Command = {
  data: new SlashCommandBuilder().setName('board').setDescription('Board a departing flight from your current hub.'),
  async execute(interaction) {
    const db = getDb();
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a departure hub to board.', ephemeral: true });
      return;
    }
    const hub = player.current_location_id;
    const boardable = routesFromHub(db, hub).filter((r) => boardingFlightForRoute(db, r.id));
    if (boardable.length === 0) {
      await interaction.reply({ content: 'No flights are boarding here right now.', ephemeral: true });
      return;
    }
    if (boardable.length === 1) {
      const result = boardFlight(db, interaction.user.id, boardable[0].id);
      await interaction.reply({
        content: result.ok ? 'You board the shuttle. Sit tight until departure.' : `Cannot board: ${result.reason}`,
        ephemeral: true,
      });
      return;
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId('board:route')
      .setPlaceholder('Which flight?')
      .addOptions(boardable.map((r) => ({
        label: getLocation(db, r.dest_location_id)?.name ?? r.dest_location_id,
        value: r.id,
      })));
    await interaction.reply({
      content: 'Choose a flight to board:',
      ephemeral: true,
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect, time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });
    collector.on('collect', async (i) => {
      await i.deferUpdate();
      const result = boardFlight(db, interaction.user.id, i.values[0]);
      await interaction.editReply({
        content: result.ok ? 'You board the shuttle. Sit tight until departure.' : `Cannot board: ${result.reason}`,
        components: [],
      });
      collector.stop('done');
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Boarding cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default board;
```

- [ ] **Step 2: Build and lint**

Run: `npm run build && npm run lint`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/commands/board.ts
git commit -m "feat: add /board command"
```

---

### Task 8: /gm transit commands

**Files:**
- Modify: `src/commands/gm.ts`
- Test: `src/commands/gmTransit.test.ts`

**Interfaces:**
- Consumes: `createRoute`, `removeRoute`, `listRoutes`, `getRoute` (transitRoutes), `getFlight`/`createFlight` (flights), `hideChannel`/`grantRoleView` + `getGmRoleId`, `buildTransitDeps`/`tickTransit` (for force-depart).
- Produces: a pure helper `makeRouteId(hubId, destId): string` (returns `${hubId}:${destId}`); `/gm transit route add|remove|list|depart` wired into the existing `/gm` handler.

- [ ] **Step 1: Write the failing test** in `src/commands/gmTransit.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { makeRouteId } from './gm.js';

describe('makeRouteId', () => {
  it('joins hub and destination ids deterministically', () => {
    expect(makeRouteId('hub1', 'dest1')).toBe('hub1:dest1');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/gmTransit.test.ts`
Expected: FAIL — `makeRouteId` is not exported.

- [ ] **Step 3: Implement** — add to `src/commands/gm.ts`

Add imports (with `.js`, only those used):
```ts
import { createRoute, getRoute, listRoutes, removeRoute, setNextDeparture } from '../db/repositories/transitRoutes.js';
import { getFlight } from '../db/repositories/flights.js';
import { buildTransitDeps } from '../discord/transitDeps.js';
import { tickTransit } from '../world/transit.js';
import { hideChannel, grantRoleView } from '../discord/visibility.js';
import { getGmRoleId } from '../db/repositories/config.js'; // if not already imported
import { ChannelType, type GuildChannel } from 'discord.js';   // if not already imported
```

Add the exported helper:
```ts
export function makeRouteId(hubId: string, destId: string): string {
  return `${hubId}:${destId}`;
}
```

Add a `transit` subcommand group to the `/gm` builder:
```ts
    .addSubcommandGroup((g) =>
      g.setName('transit').setDescription('Off-world transit routes')
        .addSubcommand((s) => s.setName('add').setDescription('Create/replace a scheduled route')
          .addChannelOption((o) => o.setName('hub').setDescription('Departure location').setRequired(true))
          .addChannelOption((o) => o.setName('destination').setDescription('Arrival location').setRequired(true))
          .addChannelOption((o) => o.setName('vehicle').setDescription('Vehicle channel').setRequired(true))
          .addIntegerOption((o) => o.setName('duration').setDescription('Flight seconds').setRequired(true))
          .addIntegerOption((o) => o.setName('interval').setDescription('Seconds between departures').setRequired(true))
          .addIntegerOption((o) => o.setName('boarding-window').setDescription('Boarding window seconds').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a route')
          .addStringOption((o) => o.setName('route').setDescription('Route id (hub:dest)').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List routes'))
        .addSubcommand((s) => s.setName('depart').setDescription('Force the next departure now (testing)')
          .addStringOption((o) => o.setName('route').setDescription('Route id (hub:dest)').setRequired(true))))
```

Add the dispatch branch (alongside the other `else if (group === ...)` branches):
```ts
    } else if (group === 'transit') {
      if (sub === 'add') {
        const hub = interaction.options.getChannel('hub', true).id;
        const dest = interaction.options.getChannel('destination', true).id;
        const vehicle = interaction.options.getChannel('vehicle', true);
        const duration = interaction.options.getInteger('duration', true);
        const interval = interaction.options.getInteger('interval', true);
        const window = interaction.options.getInteger('boarding-window', true);
        if (interval <= duration + window) {
          message = 'interval must be greater than duration + boarding-window.';
        } else {
          createRoute(db, {
            id: makeRouteId(hub, dest), hub_location_id: hub, dest_location_id: dest,
            vehicle_channel_id: vehicle.id,
            // GM enters seconds; store durations in MILLISECONDS so all transit math
            // is plain ms addition (next_departure_at/depart_at/arrive_at are ms epochs).
            flight_duration: duration * 1000, departure_interval: interval * 1000,
            boarding_window: window * 1000, next_departure_at: Date.now() + interval * 1000,
          });
          if (vehicle.type === ChannelType.GuildText) {
            await hideChannel(vehicle as GuildChannel);
            const gmRoleId = getGmRoleId(db);
            if (gmRoleId) await grantRoleView(vehicle as GuildChannel, gmRoleId);
          }
          message = `Route ${makeRouteId(hub, dest)} created.`;
        }
      } else if (sub === 'remove') {
        removeRoute(db, interaction.options.getString('route', true));
        message = 'Route removed.';
      } else if (sub === 'list') {
        const routes = listRoutes(db);
        message = routes.length
          ? routes.map((r) => `${r.id} — every ${r.departure_interval}s, ${r.flight_duration}s flight`).join('\n')
          : 'No transit routes.';
      } else {
        const routeId = interaction.options.getString('route', true);
        const route = getRoute(db, routeId);
        if (!route) {
          message = 'No such route.';
        } else {
          // bring the next departure forward to now so the next tick boards+departs promptly
          setNextDeparture(db, routeId, Date.now());
          if (!getFlight(db, routeId)) {
            await tickTransit(buildTransitDeps(interaction.client, db));
          }
          message = `Forced departure for ${routeId}.`;
        }
      }
    }
```

> Time units: all transit timestamps AND durations are stored/compared in **milliseconds** (the GM enters seconds; this `add` branch converts them with `* 1000`). `transit.ts` therefore does plain ms addition with no further conversions, and `deps.now()` is `Date.now()`. The Task 4/5 test constants are unit-agnostic integers and need no change.

- [ ] **Step 4: Run to verify it passes (and build)**

Run: `npm test -- src/commands/gmTransit.test.ts && npm run build`
Expected: test PASS; build clean.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts src/commands/gmTransit.test.ts
git commit -m "feat: add /gm transit route commands"
```

---

### Task 9: Wire transit into startup, /move, /map, and docs

**Files:**
- Modify: `src/events/ready.ts`
- Modify: `src/commands/move.ts`
- Modify: `src/world/mapView.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: `reconcileTransit`, `tickTransit`, `buildTransitDeps`, `aboardFlight`, `getConfig`.

- [ ] **Step 1: Start transit on `ready`** — `src/events/ready.ts`

Add imports:
```ts
import { buildTransitDeps } from '../discord/transitDeps.js';
import { reconcileTransit, tickTransit } from '../world/transit.js';
```
and after the weather init/interval block, add:
```ts
    const transitDeps = buildTransitDeps(client, db);
    await reconcileTransit(transitDeps);
    const transitTickSec = Number(getConfig(db, 'transit_tick_seconds') ?? 15);
    setInterval(() => { void tickTransit(transitDeps); }, transitTickSec * 1000);
```
(`getConfig` is already imported in ready.ts from the weather wiring.)

- [ ] **Step 2: Reject /move when aboard a flight** — `src/commands/move.ts`

Add `import { aboardFlight } from '../world/transit.js';` and, at the start of `execute` (before or alongside the existing registered/location guard), add:
```ts
    const aboard = aboardFlight(db, interaction.user.id);
    if (aboard) {
      const { getLocation } = await import('../db/repositories/locations.js');
      const destName = getLocation(db, aboard.route.dest_location_id)?.name ?? 'your destination';
      await interaction.reply({ content: `You're aboard a flight to ${destName}.`, ephemeral: true });
      return;
    }
```
(Prefer a static `import { getLocation } from '../db/repositories/locations.js';` at the top if not already imported.)

- [ ] **Step 3: Show aboard status in `/map`** — `src/world/mapView.ts`

In `buildMapModel`, after computing `current` and before/with the transit-status block, check flight membership and surface it via the existing `inTransitToName`/`arrivingInSeconds` fields. Add `import { aboardFlight } from './transit.js';` and:
```ts
  const aboard = aboardFlight(db, userId);
  // ... when building the returned model:
  //   inTransitToName: aboard ? (getLocation(db, aboard.route.dest_location_id)?.name ?? null) : (transitTo?.name ?? null),
  //   arrivingInSeconds: aboard ? Math.max(0, Math.round((aboard.flight.arrive_at - now) / 1000))
  //                              : (transit ? Math.max(0, Math.round((transit.arrive_at - now) / 1000)) : null),
```
Implement that precedence: if `aboard` is non-null, the status reflects the flight (destination name + arrival seconds); otherwise fall back to the existing Phase 1 transit status. Do not otherwise change the planet/entry logic.

- [ ] **Step 4: Build, lint, and run the whole suite**

Run:
```bash
npm run build && npm run lint && npm test
```
Expected: build clean, lint clean, all tests PASS (all prior phases + the new transit tests).

- [ ] **Step 5: Update `README.md`** — add a "Transit (Phase 2C)" subsection:

```markdown
### Off-world Transit (Phase 2C)

Long trips use scheduled group **flights** instead of `/move`. Each route runs a
perpetual timetable on its own **vehicle channel**:

1. `/move` to a **departure hub**.
2. When a flight is boarding, run **`/board`** (a select menu appears if the hub serves
   several routes).
3. At departure, everyone who boarded (and is still at the hub) is sealed into the
   vehicle channel for the flight — roleplay en route.
4. On arrival the bot moves you to the destination.

Empty departures are silent. While aboard, `/map` shows your flight and `/move` is
disabled. Flights are restart-safe.

**GM setup:** `/gm transit route add hub:<loc> destination:<loc> vehicle:<channel>
duration:<sec> interval:<sec> boarding-window:<sec>` (interval must exceed
duration + boarding-window). Also `/gm transit list`, `/gm transit remove route:<id>`,
and `/gm transit depart route:<id>` (force a departure for testing/events).
```

- [ ] **Step 6: Commit**

```bash
git add src/events/ready.ts src/commands/move.ts src/world/mapView.ts README.md
git commit -m "feat: wire transit startup tick, /move aboard-guard, /map aboard status"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/board` and the `/gm transit`
subcommands with Discord.

## Phase 2C acceptance

- A GM can create a route (hub → destination, vehicle channel, timings); the vehicle
  channel is hidden by default.
- Routes run a perpetual timetable: boarding opens, players `/board` at the hub, the
  flight departs on time with those still present, flies for its duration, and arrives
  passengers at the destination — all via per-user channel visibility, no renames.
- Empty departures are silent no-ops; the schedule always advances.
- While aboard, `current_location` is null, `/move` is rejected with a flight message,
  and `/map` shows the flight + ETA.
- Restarting mid-flight completes the arrival; missed empty departures are skipped and
  schedules roll forward.
- Off-world routes never appear in the local `/move` list. `flights.kind` reserves the
  Phase 3 charter seam. All pure logic is unit-tested against in-memory SQLite.
```
