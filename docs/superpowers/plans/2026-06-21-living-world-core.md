# Living World Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Phase 1 navigation spine for loxbot — persistence, an auto-detected world map, character registration, and movement with simulated travel time via per-player channel visibility — on top of the existing discord.js + TypeScript scaffold.

**Architecture:** Domain logic (`src/db`, `src/world`) is pure TypeScript with no discord.js imports, tested against in-memory SQLite. Discord effects happen behind thin adapters (`src/discord`) injected into the domain. Slash commands and gateway events (auto-discovered by the existing loaders) wire the two together. SQLite (`better-sqlite3`) is the single source of truth; in-memory timers are rebuilt from the DB on startup.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18 (developed on Node 22). discord.js v14.
- ESM with NodeNext resolution: **every relative import must include the `.js` extension** (even from `.ts` sources).
- All environment access goes through `src/lib/env.ts`; all runtime/game config goes through the `config` repository (DB), never `process.env` directly.
- **No channel renames or channel create/delete to represent game state.** Visibility is per-user `VIEW_CHANNEL` permission overwrites on permanent channels.
- SQLite is the source of truth. Timers are in-memory and always reconstructable from the `transits` table on startup.
- Route storage is canonical bidirectional: endpoints sorted so `a_id < b_id` (string compare).
- TDD: write the failing test first. Commit after each task.

---

## File Structure

```
src/
  db/
    connection.ts        Open DB, apply schema, expose typed Database.
    schema.ts            DDL string + applySchema().
    repositories/
      config.ts          Key/value config + typed accessors.
      species.ts         Species list.
      locations.ts       Location rows (active/retired).
      routes.ts          Canonical bidirectional route overrides.
      players.ts         Player/character rows.
      transits.ts        In-flight travel rows.
  world/
    graph.ts             Pure reachability/adjacency.
    movement.ts          Duration calc + transit state machine + reconcile (deps injected).
    locationSync.ts      Reconcile DB locations from channel events.
  discord/
    visibility.ts        Grant/revoke per-user channel view; hide channel; grant GM role view.
    errorReporter.ts     Post errors to the GM error channel; install global handlers.
    movementDeps.ts      Build the real MovementDeps from a live client.
  commands/
    register.ts          /register
    move.ts              /move
    gm.ts                /gm command group
  events/
    channelCreate.ts     Auto-register new world locations.
    channelUpdate.ts     Sync name / category membership.
    channelDelete.ts     Retire location, evacuate players.
    guildMemberRemove.ts Retire departing players, cancel transit.
    ready.ts             (modify) reconcile transits + GM role view on startup.
  lib/
    env.ts               (modify) add optional DATABASE_PATH.
    ids.ts               canonicalPair() + channel-name parsing.
  types.ts               (modify) add domain row types + MovementDeps.
```

---

### Task 1: Test tooling and runtime dependencies

**Files:**
- Modify: `package.json`
- Create: `vitest.config.ts`
- Create: `src/lib/ids.ts`
- Test: `src/lib/ids.test.ts`

**Interfaces:**
- Produces: `canonicalPair(a: string, b: string): [string, string]`; `parseLocationName(name: string): { planet: string; place: string } | null`

- [ ] **Step 1: Add dependencies and the test script**

Run:
```bash
npm install better-sqlite3
npm install -D vitest @types/better-sqlite3
```

Then edit `package.json` `scripts` to add:
```json
    "test": "vitest run",
    "test:watch": "vitest"
```

- [ ] **Step 2: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
```

- [ ] **Step 3: Write the failing test** in `src/lib/ids.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { canonicalPair, parseLocationName } from './ids.js';

describe('canonicalPair', () => {
  it('orders endpoints deterministically regardless of argument order', () => {
    expect(canonicalPair('b', 'a')).toEqual(['a', 'b']);
    expect(canonicalPair('a', 'b')).toEqual(['a', 'b']);
  });
});

describe('parseLocationName', () => {
  it('parses planet-place', () => {
    expect(parseLocationName('abrogate-tavern')).toEqual({
      planet: 'abrogate',
      place: 'tavern',
    });
  });
  it('keeps underscores in the place segment', () => {
    expect(parseLocationName('abrogate-space_elevator')).toEqual({
      planet: 'abrogate',
      place: 'space_elevator',
    });
  });
  it('rejects malformed names', () => {
    expect(parseLocationName('lobby')).toBeNull();
    expect(parseLocationName('Abrogate-Tavern')).toBeNull();
  });
});
```

- [ ] **Step 4: Run the test to verify it fails**

Run: `npm test -- src/lib/ids.test.ts`
Expected: FAIL — cannot find module `./ids.js`.

- [ ] **Step 5: Implement `src/lib/ids.ts`**

```ts
/** Sort two ids so routes are stored once per unordered pair. */
export function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

const LOCATION_NAME = /^([a-z0-9]+)-([a-z0-9_]+)$/;

/** Parse a "planet-place" channel name. Returns null if it does not match. */
export function parseLocationName(
  name: string,
): { planet: string; place: string } | null {
  const match = LOCATION_NAME.exec(name);
  if (!match) return null;
  return { planet: match[1], place: match[2] };
}
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `npm test -- src/lib/ids.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json vitest.config.ts src/lib/ids.ts src/lib/ids.test.ts
git commit -m "chore: add vitest + better-sqlite3 and id helpers"
```

---

### Task 2: Database schema and connection

**Files:**
- Create: `src/db/schema.ts`
- Create: `src/db/connection.ts`
- Test: `src/db/connection.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `applySchema(db: Database): void`; `openDb(path: string): Database` (re-exports `better-sqlite3` `Database` type as `Db`).
- Consumes: nothing.

- [ ] **Step 1: Add the shared `Db` type to `src/types.ts`**

Append:
```ts
import type DatabaseConstructor from 'better-sqlite3';
export type Db = DatabaseConstructor.Database;
```

- [ ] **Step 2: Write the failing test** in `src/db/connection.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';

describe('applySchema', () => {
  it('creates every core table', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r: { name: string }) => r.name);
    for (const t of ['config', 'species', 'locations', 'routes', 'players', 'transits']) {
      expect(tables).toContain(t);
    }
  });

  it('is idempotent', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(() => applySchema(db)).not.toThrow();
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test -- src/db/connection.test.ts`
Expected: FAIL — cannot find module `./schema.js`.

- [ ] **Step 4: Implement `src/db/schema.ts`**

```ts
import type { Db } from '../types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS species (
  name TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  planet TEXT NOT NULL,
  place TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS routes (
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  state TEXT NOT NULL,
  duration_override INTEGER,
  PRIMARY KEY (a_id, b_id)
);
CREATE TABLE IF NOT EXISTS players (
  user_id TEXT PRIMARY KEY,
  character_name TEXT NOT NULL,
  species TEXT NOT NULL,
  current_location_id TEXT,
  state TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transits (
  user_id TEXT PRIMARY KEY,
  from_id TEXT,
  to_id TEXT NOT NULL,
  method TEXT NOT NULL,
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
);
`;

/** Create all tables if they do not exist. Safe to call repeatedly. */
export function applySchema(db: Db): void {
  db.exec(SCHEMA);
}
```

- [ ] **Step 5: Implement `src/db/connection.ts`**

```ts
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../types.js';
import { applySchema } from './schema.js';

/** Open (creating parent dirs as needed), enable WAL, and apply the schema. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  applySchema(db);
  return db;
}

let instance: Db | undefined;

/** Initialize the process-wide database. Call once at startup. */
export function initDb(path: string): Db {
  instance = openDb(path);
  return instance;
}

/** Get the initialized database, or throw if init was skipped. */
export function getDb(): Db {
  if (!instance) throw new Error('Database not initialized. Call initDb() first.');
  return instance;
}
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `npm test -- src/db/connection.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/db/connection.ts src/db/connection.test.ts src/types.ts
git commit -m "feat: add sqlite schema and connection"
```

---

### Task 3: Config and species repositories

**Files:**
- Create: `src/db/repositories/config.ts`
- Create: `src/db/repositories/species.ts`
- Test: `src/db/repositories/config.test.ts`
- Test: `src/db/repositories/species.test.ts`

**Interfaces:**
- Consumes: `Db`, `applySchema`.
- Produces:
  - config: `getConfig(db, key): string | undefined`, `setConfig(db, key, value): void`, `getSpawnLocationId(db)`, `setSpawnLocationId(db, id)`, `getErrorChannelId(db)`, `setErrorChannelId(db, id)`, `getGmRoleId(db)`, `setGmRoleId(db, id)`, `getWorldCategoryIds(db): string[]`, `addWorldCategory(db, id)`, `removeWorldCategory(db, id)`, `getTravelDurations(db): TravelDurations`, `setTravelDuration(db, method, seconds)`. Type `TravelMethod = 'walk' | 'bike' | 'vehicle'`; `TravelDurations = Record<TravelMethod, number>`.
  - species: `addSpecies(db, name)`, `removeSpecies(db, name)`, `listSpecies(db): string[]`, `speciesExists(db, name): boolean`.

- [ ] **Step 1: Write the failing config test** in `src/db/repositories/config.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  addWorldCategory,
  getTravelDurations,
  getWorldCategoryIds,
  setSpawnLocationId,
  getSpawnLocationId,
  setTravelDuration,
} from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('config repo', () => {
  it('round-trips a scalar setting', () => {
    const db = freshDb();
    expect(getSpawnLocationId(db)).toBeUndefined();
    setSpawnLocationId(db, 'loc1');
    expect(getSpawnLocationId(db)).toBe('loc1');
  });

  it('stores world categories as a set', () => {
    const db = freshDb();
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat2');
    expect(getWorldCategoryIds(db).sort()).toEqual(['cat1', 'cat2']);
  });

  it('returns default travel durations then overrides one', () => {
    const db = freshDb();
    expect(getTravelDurations(db)).toEqual({ walk: 60, bike: 30, vehicle: 10 });
    setTravelDuration(db, 'walk', 90);
    expect(getTravelDurations(db).walk).toBe(90);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/config.test.ts`
Expected: FAIL — cannot find module `./config.js`.

- [ ] **Step 3: Implement `src/db/repositories/config.ts`**

```ts
import type { Db } from '../../types.js';

export type TravelMethod = 'walk' | 'bike' | 'vehicle';
export type TravelDurations = Record<TravelMethod, number>;

const DEFAULT_DURATIONS: TravelDurations = { walk: 60, bike: 30, vehicle: 10 };

export function getConfig(db: Db, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setConfig(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO config (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export const getSpawnLocationId = (db: Db) => getConfig(db, 'spawn_location_id');
export const setSpawnLocationId = (db: Db, id: string) =>
  setConfig(db, 'spawn_location_id', id);
export const getErrorChannelId = (db: Db) => getConfig(db, 'error_channel_id');
export const setErrorChannelId = (db: Db, id: string) =>
  setConfig(db, 'error_channel_id', id);
export const getGmRoleId = (db: Db) => getConfig(db, 'gm_role_id');
export const setGmRoleId = (db: Db, id: string) => setConfig(db, 'gm_role_id', id);

export function getWorldCategoryIds(db: Db): string[] {
  const raw = getConfig(db, 'world_category_ids');
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export function addWorldCategory(db: Db, id: string): void {
  const set = new Set(getWorldCategoryIds(db));
  set.add(id);
  setConfig(db, 'world_category_ids', JSON.stringify([...set]));
}

export function removeWorldCategory(db: Db, id: string): void {
  const next = getWorldCategoryIds(db).filter((c) => c !== id);
  setConfig(db, 'world_category_ids', JSON.stringify(next));
}

export function getTravelDurations(db: Db): TravelDurations {
  const raw = getConfig(db, 'travel_durations');
  return raw
    ? { ...DEFAULT_DURATIONS, ...(JSON.parse(raw) as Partial<TravelDurations>) }
    : { ...DEFAULT_DURATIONS };
}

export function setTravelDuration(
  db: Db,
  method: TravelMethod,
  seconds: number,
): void {
  const next = { ...getTravelDurations(db), [method]: seconds };
  setConfig(db, 'travel_durations', JSON.stringify(next));
}
```

- [ ] **Step 4: Write the failing species test** in `src/db/repositories/species.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addSpecies, listSpecies, removeSpecies, speciesExists } from './species.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('species repo', () => {
  it('adds, lists, checks, and removes species', () => {
    const db = freshDb();
    addSpecies(db, 'human');
    addSpecies(db, 'vulpine');
    addSpecies(db, 'human'); // idempotent
    expect(listSpecies(db).sort()).toEqual(['human', 'vulpine']);
    expect(speciesExists(db, 'human')).toBe(true);
    expect(speciesExists(db, 'martian')).toBe(false);
    removeSpecies(db, 'human');
    expect(speciesExists(db, 'human')).toBe(false);
  });
});
```

- [ ] **Step 5: Implement `src/db/repositories/species.ts`**

```ts
import type { Db } from '../../types.js';

export function addSpecies(db: Db, name: string): void {
  db.prepare('INSERT OR IGNORE INTO species (name) VALUES (?)').run(name);
}

export function removeSpecies(db: Db, name: string): void {
  db.prepare('DELETE FROM species WHERE name = ?').run(name);
}

export function listSpecies(db: Db): string[] {
  return db
    .prepare('SELECT name FROM species ORDER BY name')
    .all()
    .map((r) => (r as { name: string }).name);
}

export function speciesExists(db: Db, name: string): boolean {
  return (
    db.prepare('SELECT 1 FROM species WHERE name = ?').get(name) !== undefined
  );
}
```

- [ ] **Step 6: Run both tests to verify they pass**

Run: `npm test -- src/db/repositories/config.test.ts src/db/repositories/species.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts src/db/repositories/species.ts src/db/repositories/species.test.ts
git commit -m "feat: add config and species repositories"
```

---

### Task 4: Locations repository

**Files:**
- Create: `src/db/repositories/locations.ts`
- Test: `src/db/repositories/locations.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `Db`.
- Produces: type `LocationRow { id, planet, place, name, state: 'active' | 'retired', created_at }`; `upsertLocation(db, { id, planet, place, name, now })`, `getLocation(db, id): LocationRow | undefined`, `listActiveLocations(db): LocationRow[]`, `listActiveLocationsByPlanet(db, planet): LocationRow[]`, `retireLocation(db, id)`, `restoreLocation(db, id)`, `renameLocation(db, id, { planet, place, name })`.

- [ ] **Step 1: Add `LocationRow` to `src/types.ts`**

```ts
export interface LocationRow {
  id: string;
  planet: string;
  place: string;
  name: string;
  state: 'active' | 'retired';
  created_at: number;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/locations.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocation,
  listActiveLocations,
  listActiveLocationsByPlanet,
  renameLocation,
  restoreLocation,
  retireLocation,
  upsertLocation,
} from './locations.js';

function seed() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 100 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 100 });
  upsertLocation(db, { id: '3', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 100 });
  return db;
}

describe('locations repo', () => {
  it('lists active locations and filters by planet', () => {
    const db = seed();
    expect(listActiveLocations(db).map((l) => l.id).sort()).toEqual(['1', '2', '3']);
    expect(listActiveLocationsByPlanet(db, 'abrogate').map((l) => l.id).sort()).toEqual(['1', '2']);
  });

  it('retire hides from active lists; restore brings it back', () => {
    const db = seed();
    retireLocation(db, '2');
    expect(listActiveLocations(db).map((l) => l.id).sort()).toEqual(['1', '3']);
    expect(getLocation(db, '2')?.state).toBe('retired');
    restoreLocation(db, '2');
    expect(getLocation(db, '2')?.state).toBe('active');
  });

  it('rename updates planet/place/name', () => {
    const db = seed();
    renameLocation(db, '1', { planet: 'abrogate', place: 'pub', name: 'abrogate-pub' });
    expect(getLocation(db, '1')).toMatchObject({ place: 'pub', name: 'abrogate-pub' });
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/locations.test.ts`
Expected: FAIL — cannot find module `./locations.js`.

- [ ] **Step 4: Implement `src/db/repositories/locations.ts`**

```ts
import type { Db, LocationRow } from '../../types.js';

export function upsertLocation(
  db: Db,
  loc: { id: string; planet: string; place: string; name: string; now: number },
): void {
  db.prepare(
    `INSERT INTO locations (id, planet, place, name, state, created_at)
     VALUES (@id, @planet, @place, @name, 'active', @now)
     ON CONFLICT(id) DO UPDATE SET
       planet = excluded.planet, place = excluded.place,
       name = excluded.name, state = 'active'`,
  ).run(loc);
}

export function getLocation(db: Db, id: string): LocationRow | undefined {
  return db.prepare('SELECT * FROM locations WHERE id = ?').get(id) as
    | LocationRow
    | undefined;
}

export function listActiveLocations(db: Db): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active'")
    .all() as LocationRow[];
}

export function listActiveLocationsByPlanet(db: Db, planet: string): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active' AND planet = ?")
    .all(planet) as LocationRow[];
}

export function retireLocation(db: Db, id: string): void {
  db.prepare("UPDATE locations SET state = 'retired' WHERE id = ?").run(id);
}

export function restoreLocation(db: Db, id: string): void {
  db.prepare("UPDATE locations SET state = 'active' WHERE id = ?").run(id);
}

export function renameLocation(
  db: Db,
  id: string,
  fields: { planet: string; place: string; name: string },
): void {
  db.prepare(
    'UPDATE locations SET planet = @planet, place = @place, name = @name WHERE id = @id',
  ).run({ id, ...fields });
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/locations.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/locations.ts src/db/repositories/locations.test.ts src/types.ts
git commit -m "feat: add locations repository"
```

---

### Task 5: Routes repository

**Files:**
- Create: `src/db/repositories/routes.ts`
- Test: `src/db/repositories/routes.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `Db`, `canonicalPair`.
- Produces: type `RouteRow { a_id, b_id, state: 'open' | 'cut', duration_override: number | null }`; `getRoute(db, x, y): RouteRow | undefined`, `setRouteState(db, x, y, state)`, `setRouteDuration(db, x, y, seconds)`, `listRoutesFor(db, id): RouteRow[]`.

- [ ] **Step 1: Add `RouteRow` to `src/types.ts`**

```ts
export interface RouteRow {
  a_id: string;
  b_id: string;
  state: 'open' | 'cut';
  duration_override: number | null;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/routes.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getRoute, listRoutesFor, setRouteDuration, setRouteState } from './routes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('routes repo', () => {
  it('stores a route once regardless of endpoint order', () => {
    const db = freshDb();
    setRouteState(db, '2', '1', 'cut');
    expect(getRoute(db, '1', '2')?.state).toBe('cut');
    expect(getRoute(db, '2', '1')?.state).toBe('cut');
  });

  it('updates state and duration on the same canonical row', () => {
    const db = freshDb();
    setRouteState(db, '1', '2', 'open');
    setRouteDuration(db, '2', '1', 45);
    const route = getRoute(db, '1', '2');
    expect(route).toMatchObject({ state: 'open', duration_override: 45 });
  });

  it('lists routes touching a given location', () => {
    const db = freshDb();
    setRouteState(db, '1', '2', 'open');
    setRouteState(db, '3', '1', 'cut');
    setRouteState(db, '4', '5', 'open');
    expect(listRoutesFor(db, '1').length).toBe(2);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/routes.test.ts`
Expected: FAIL — cannot find module `./routes.js`.

- [ ] **Step 4: Implement `src/db/repositories/routes.ts`**

```ts
import { canonicalPair } from '../../lib/ids.js';
import type { Db, RouteRow } from '../../types.js';

export function getRoute(db: Db, x: string, y: string): RouteRow | undefined {
  const [a, b] = canonicalPair(x, y);
  return db
    .prepare('SELECT * FROM routes WHERE a_id = ? AND b_id = ?')
    .get(a, b) as RouteRow | undefined;
}

export function setRouteState(
  db: Db,
  x: string,
  y: string,
  state: 'open' | 'cut',
): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(a_id, b_id) DO UPDATE SET state = excluded.state`,
  ).run(a, b, state);
}

export function setRouteDuration(
  db: Db,
  x: string,
  y: string,
  seconds: number,
): void {
  const [a, b] = canonicalPair(x, y);
  db.prepare(
    `INSERT INTO routes (a_id, b_id, state, duration_override)
     VALUES (?, ?, 'open', ?)
     ON CONFLICT(a_id, b_id) DO UPDATE SET duration_override = excluded.duration_override`,
  ).run(a, b, seconds);
}

export function listRoutesFor(db: Db, id: string): RouteRow[] {
  return db
    .prepare('SELECT * FROM routes WHERE a_id = ? OR b_id = ?')
    .all(id, id) as RouteRow[];
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/routes.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/routes.ts src/db/repositories/routes.test.ts src/types.ts
git commit -m "feat: add routes repository"
```

---

### Task 6: Players repository

**Files:**
- Create: `src/db/repositories/players.ts`
- Test: `src/db/repositories/players.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `Db`.
- Produces: type `PlayerRow { user_id, character_name, species, current_location_id: string | null, state: 'active' | 'retired', created_at }`; `createPlayer(db, { userId, characterName, species, locationId, now })`, `getPlayer(db, userId): PlayerRow | undefined`, `setPlayerLocation(db, userId, locationId | null)`, `retirePlayer(db, userId)`, `listActivePlayersAt(db, locationId): PlayerRow[]`.

- [ ] **Step 1: Add `PlayerRow` to `src/types.ts`**

```ts
export interface PlayerRow {
  user_id: string;
  character_name: string;
  species: string;
  current_location_id: string | null;
  state: 'active' | 'retired';
  created_at: number;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/players.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  createPlayer,
  getPlayer,
  listActivePlayersAt,
  retirePlayer,
  setPlayerLocation,
} from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('players repo', () => {
  it('creates and reads a player', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc1', now: 1 });
    expect(getPlayer(db, 'u1')).toMatchObject({
      character_name: 'Loxen',
      species: 'vulpine',
      current_location_id: 'loc1',
      state: 'active',
    });
  });

  it('moves a player and supports the in-transit null location', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc1', now: 1 });
    setPlayerLocation(db, 'u1', null);
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
    setPlayerLocation(db, 'u1', 'loc2');
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('loc2');
  });

  it('lists only active players at a location', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'A', species: 's', locationId: 'loc1', now: 1 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'loc1', now: 1 });
    retirePlayer(db, 'u2');
    expect(listActivePlayersAt(db, 'loc1').map((p) => p.user_id)).toEqual(['u1']);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/players.test.ts`
Expected: FAIL — cannot find module `./players.js`.

- [ ] **Step 4: Implement `src/db/repositories/players.ts`**

```ts
import type { Db, PlayerRow } from '../../types.js';

export function createPlayer(
  db: Db,
  p: {
    userId: string;
    characterName: string;
    species: string;
    locationId: string | null;
    now: number;
  },
): void {
  db.prepare(
    `INSERT INTO players (user_id, character_name, species, current_location_id, state, created_at)
     VALUES (@userId, @characterName, @species, @locationId, 'active', @now)
     ON CONFLICT(user_id) DO UPDATE SET
       character_name = excluded.character_name,
       species = excluded.species,
       current_location_id = excluded.current_location_id,
       state = 'active'`,
  ).run(p);
}

export function getPlayer(db: Db, userId: string): PlayerRow | undefined {
  return db.prepare('SELECT * FROM players WHERE user_id = ?').get(userId) as
    | PlayerRow
    | undefined;
}

export function setPlayerLocation(
  db: Db,
  userId: string,
  locationId: string | null,
): void {
  db.prepare(
    'UPDATE players SET current_location_id = ? WHERE user_id = ?',
  ).run(locationId, userId);
}

export function retirePlayer(db: Db, userId: string): void {
  db.prepare("UPDATE players SET state = 'retired' WHERE user_id = ?").run(userId);
}

export function listActivePlayersAt(db: Db, locationId: string): PlayerRow[] {
  return db
    .prepare(
      "SELECT * FROM players WHERE state = 'active' AND current_location_id = ?",
    )
    .all(locationId) as PlayerRow[];
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/players.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/players.ts src/db/repositories/players.test.ts src/types.ts
git commit -m "feat: add players repository"
```

---

### Task 7: Transits repository

**Files:**
- Create: `src/db/repositories/transits.ts`
- Test: `src/db/repositories/transits.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `Db`.
- Produces: type `TransitRow { user_id, from_id: string | null, to_id, method, depart_at, arrive_at }`; `createTransit(db, row)`, `getTransit(db, userId): TransitRow | undefined`, `deleteTransit(db, userId)`, `listTransits(db): TransitRow[]`.

- [ ] **Step 1: Add `TransitRow` to `src/types.ts`**

```ts
export interface TransitRow {
  user_id: string;
  from_id: string | null;
  to_id: string;
  method: string;
  depart_at: number;
  arrive_at: number;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/transits.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createTransit, deleteTransit, getTransit, listTransits } from './transits.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

const row = {
  user_id: 'u1',
  from_id: 'loc1',
  to_id: 'loc2',
  method: 'walk',
  depart_at: 1000,
  arrive_at: 1060,
};

describe('transits repo', () => {
  it('creates, reads, lists, and deletes a transit', () => {
    const db = freshDb();
    createTransit(db, row);
    expect(getTransit(db, 'u1')).toMatchObject(row);
    expect(listTransits(db)).toHaveLength(1);
    deleteTransit(db, 'u1');
    expect(getTransit(db, 'u1')).toBeUndefined();
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/transits.test.ts`
Expected: FAIL — cannot find module `./transits.js`.

- [ ] **Step 4: Implement `src/db/repositories/transits.ts`**

```ts
import type { Db, TransitRow } from '../../types.js';

export function createTransit(db: Db, row: TransitRow): void {
  db.prepare(
    `INSERT INTO transits (user_id, from_id, to_id, method, depart_at, arrive_at)
     VALUES (@user_id, @from_id, @to_id, @method, @depart_at, @arrive_at)
     ON CONFLICT(user_id) DO UPDATE SET
       from_id = excluded.from_id, to_id = excluded.to_id,
       method = excluded.method, depart_at = excluded.depart_at,
       arrive_at = excluded.arrive_at`,
  ).run(row);
}

export function getTransit(db: Db, userId: string): TransitRow | undefined {
  return db.prepare('SELECT * FROM transits WHERE user_id = ?').get(userId) as
    | TransitRow
    | undefined;
}

export function deleteTransit(db: Db, userId: string): void {
  db.prepare('DELETE FROM transits WHERE user_id = ?').run(userId);
}

export function listTransits(db: Db): TransitRow[] {
  return db.prepare('SELECT * FROM transits').all() as TransitRow[];
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/transits.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/transits.ts src/db/repositories/transits.test.ts src/types.ts
git commit -m "feat: add transits repository"
```

---

### Task 8: World graph (reachability)

**Files:**
- Create: `src/world/graph.ts`
- Test: `src/world/graph.test.ts`

**Interfaces:**
- Consumes: `Db`, `getLocation`, `listActiveLocationsByPlanet`, `getRoute`, `listRoutesFor`, `LocationRow`.
- Produces: `getReachable(db, fromId): LocationRow[]`; `computeDuration(db, fromId, toId, method: TravelMethod): number`.

- [ ] **Step 1: Write the failing test** in `src/world/graph.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { setRouteDuration, setRouteState } from '../db/repositories/routes.js';
import { computeDuration, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  upsertLocation(db, { id: '3', planet: 'abrogate', place: 'shop', name: 'abrogate-shop', now: 1 });
  upsertLocation(db, { id: '9', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 1 });
  return db;
}

describe('getReachable', () => {
  it('connects same-planet active locations by default', () => {
    const db = world();
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });

  it('excludes cut routes and retired locations', () => {
    const db = world();
    setRouteState(db, '1', '2', 'cut');
    retireLocation(db, '3');
    expect(getReachable(db, '1').map((l) => l.id)).toEqual([]);
  });

  it('includes explicit open cross-planet routes', () => {
    const db = world();
    setRouteState(db, '1', '9', 'open');
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3', '9']);
  });

  it('returns nothing from a retired or unknown origin', () => {
    const db = world();
    retireLocation(db, '1');
    expect(getReachable(db, '1')).toEqual([]);
    expect(getReachable(db, 'nope')).toEqual([]);
  });
});

describe('computeDuration', () => {
  it('uses the method default when no override', () => {
    const db = world();
    expect(computeDuration(db, '1', '2', 'walk')).toBe(60);
  });

  it('uses a route override when present', () => {
    const db = world();
    setRouteDuration(db, '1', '2', 5);
    expect(computeDuration(db, '1', '2', 'walk')).toBe(5);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/graph.test.ts`
Expected: FAIL — cannot find module `./graph.js`.

- [ ] **Step 3: Implement `src/world/graph.ts`**

```ts
import {
  type TravelMethod,
  getTravelDurations,
} from '../db/repositories/config.js';
import {
  getLocation,
  listActiveLocationsByPlanet,
} from '../db/repositories/locations.js';
import { getRoute, listRoutesFor } from '../db/repositories/routes.js';
import type { Db, LocationRow } from '../types.js';

/** Active locations reachable in one hop from `fromId`. */
export function getReachable(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];

  const reachable = new Map<string, LocationRow>();

  // Same-planet locations are connected unless explicitly cut.
  for (const loc of listActiveLocationsByPlanet(db, from.planet)) {
    if (loc.id === fromId) continue;
    const route = getRoute(db, fromId, loc.id);
    if (!route || route.state !== 'cut') reachable.set(loc.id, loc);
  }

  // Explicit open routes add connections (e.g. cross-planet shortcuts).
  for (const route of listRoutesFor(db, fromId)) {
    if (route.state !== 'open') continue;
    const otherId = route.a_id === fromId ? route.b_id : route.a_id;
    const other = getLocation(db, otherId);
    if (other && other.state === 'active') reachable.set(other.id, other);
  }

  return [...reachable.values()];
}

/** Travel time in seconds for a hop via `method`, honoring route overrides. */
export function computeDuration(
  db: Db,
  fromId: string,
  toId: string,
  method: TravelMethod,
): number {
  const route = getRoute(db, fromId, toId);
  if (route?.duration_override != null) return route.duration_override;
  return getTravelDurations(db)[method];
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/graph.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/graph.ts src/world/graph.test.ts
git commit -m "feat: add world graph reachability and duration"
```

---

### Task 9: Movement service and restart reconciliation

**Files:**
- Create: `src/world/movement.ts`
- Test: `src/world/movement.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `Db`, `computeDuration`, `getReachable`, transit/player repos.
- Produces: in `src/types.ts`, `MovementDeps`:
  ```ts
  export interface MovementDeps {
    db: Db;
    now(): number;
    grantView(userId: string, channelId: string): Promise<void>;
    revokeView(userId: string, channelId: string): Promise<void>;
    dmUser(userId: string, message: string): Promise<void>;
    announce(channelId: string, message: string): Promise<void>;
    schedule(userId: string, delayMs: number, run: () => void): void;
    cancel(userId: string): void;
  }
  ```
  and functions `beginTransit(deps, userId, toId, method): Promise<{ ok: boolean; reason?: string; arriveAt?: number }>`, `completeTransit(deps, userId): Promise<void>`, `reconcile(deps): Promise<void>`.

- [ ] **Step 1: Add `MovementDeps` to `src/types.ts`** (exact block from Interfaces above).

- [ ] **Step 2: Write the failing test** in `src/world/movement.test.ts`

```ts
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { createTransit, getTransit } from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { beginTransit, completeTransit, reconcile } from './movement.js';

function makeDeps(now = 1000): MovementDeps & { calls: string[] } {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 's', locationId: '1', now: 1 });
  const calls: string[] = [];
  return {
    db,
    calls,
    now: () => now,
    grantView: vi.fn(async (u, c) => void calls.push(`grant:${u}:${c}`)),
    revokeView: vi.fn(async (u, c) => void calls.push(`revoke:${u}:${c}`)),
    dmUser: vi.fn(async (u) => void calls.push(`dm:${u}`)),
    announce: vi.fn(async (c) => void calls.push(`announce:${c}`)),
    schedule: vi.fn(),
    cancel: vi.fn(),
  };
}

describe('beginTransit', () => {
  it('rejects a move to an unreachable location', async () => {
    const deps = makeDeps();
    const res = await beginTransit(deps, 'u1', 'nope', 'walk');
    expect(res.ok).toBe(false);
    expect(getTransit(deps.db, 'u1')).toBeUndefined();
  });

  it('rejects a move while already in transit', async () => {
    const deps = makeDeps();
    createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'walk', depart_at: 1, arrive_at: 2 });
    const res = await beginTransit(deps, 'u1', '2', 'walk');
    expect(res.ok).toBe(false);
  });

  it('revokes the origin view, nulls location, writes transit, DMs, and schedules', async () => {
    const deps = makeDeps(1000);
    const res = await beginTransit(deps, 'u1', '2', 'walk');
    expect(res).toMatchObject({ ok: true, arriveAt: 1000 + 60 * 1000 });
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBeNull();
    expect(getTransit(deps.db, 'u1')?.to_id).toBe('2');
    expect(deps.calls).toContain('revoke:u1:1');
    expect(deps.calls).toContain('dm:u1');
    expect(deps.schedule).toHaveBeenCalledWith('u1', 60 * 1000, expect.any(Function));
  });
});

describe('completeTransit', () => {
  it('grants the destination view, sets location, clears transit, announces', async () => {
    const deps = makeDeps(1000);
    await beginTransit(deps, 'u1', '2', 'walk');
    await completeTransit(deps, 'u1');
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2');
    expect(getTransit(deps.db, 'u1')).toBeUndefined();
    expect(deps.calls).toContain('grant:u1:2');
    expect(deps.calls).toContain('announce:2');
  });
});

describe('reconcile', () => {
  it('completes arrived trips and reschedules pending ones', async () => {
    const deps = makeDeps(5000);
    createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'walk', depart_at: 0, arrive_at: 4000 });
    createPlayer(deps.db, { userId: 'u2', characterName: 'B', species: 's', locationId: null, now: 1 });
    createTransit(deps.db, { user_id: 'u2', from_id: '1', to_id: '2', method: 'walk', depart_at: 0, arrive_at: 9000 });
    await reconcile(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('2'); // arrived
    expect(deps.schedule).toHaveBeenCalledWith('u2', 4000, expect.any(Function)); // 9000-5000
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/movement.test.ts`
Expected: FAIL — cannot find module `./movement.js`.

- [ ] **Step 4: Implement `src/world/movement.ts`**

```ts
import type { TravelMethod } from '../db/repositories/config.js';
import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import {
  createTransit,
  deleteTransit,
  getTransit,
  listTransits,
} from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { computeDuration, getReachable } from './graph.js';

export async function beginTransit(
  deps: MovementDeps,
  userId: string,
  toId: string,
  method: TravelMethod,
): Promise<{ ok: boolean; reason?: string; arriveAt?: number }> {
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

  const seconds = computeDuration(db, fromId, toId, method);
  const departAt = deps.now();
  const arriveAt = departAt + seconds * 1000;

  await deps.revokeView(userId, fromId);
  setPlayerLocation(db, userId, null);
  createTransit(db, {
    user_id: userId,
    from_id: fromId,
    to_id: toId,
    method,
    depart_at: departAt,
    arrive_at: arriveAt,
  });
  await deps.dmUser(
    userId,
    `Traveling by ${method}. You will arrive in ${seconds}s.`,
  );
  deps.schedule(userId, arriveAt - departAt, () => {
    void completeTransit(deps, userId);
  });
  return { ok: true, arriveAt };
}

export async function completeTransit(
  deps: MovementDeps,
  userId: string,
): Promise<void> {
  const { db } = deps;
  const transit = getTransit(db, userId);
  if (!transit) return;
  await deps.grantView(userId, transit.to_id);
  setPlayerLocation(db, userId, transit.to_id);
  deleteTransit(db, userId);
  const player = getPlayer(db, userId);
  const who = player?.character_name ?? 'Someone';
  await deps.announce(transit.to_id, `*${who} arrives.*`);
}

/** Rebuild timers from the DB after a restart. */
export async function reconcile(deps: MovementDeps): Promise<void> {
  const now = deps.now();
  for (const transit of listTransits(deps.db)) {
    if (transit.arrive_at <= now) {
      await completeTransit(deps, transit.user_id);
    } else {
      deps.schedule(transit.user_id, transit.arrive_at - now, () => {
        void completeTransit(deps, transit.user_id);
      });
    }
  }
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/movement.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add src/world/movement.ts src/world/movement.test.ts src/types.ts
git commit -m "feat: add movement service and restart reconciliation"
```

---

### Task 10: Discord visibility adapter

**Files:**
- Create: `src/discord/visibility.ts`
- Test: `src/discord/visibility.test.ts`

**Interfaces:**
- Consumes: discord.js `Client`, `PermissionFlagsBits`.
- Produces: `hideChannel(channel): Promise<void>` (deny `@everyone` ViewChannel), `grantUserView(channel, userId)`, `revokeUserView(channel, userId)`, `grantRoleView(channel, roleId)`. A higher-level `makeVisibilityFns(client)` returning `{ grantView, revokeView }` matching `MovementDeps` (resolves channel by id, no-ops if missing).

- [ ] **Step 1: Write the failing test** in `src/discord/visibility.test.ts`

This adapter is thin; the test verifies channel-resolution and no-op-on-missing logic with a fake client.

```ts
import { describe, expect, it, vi } from 'vitest';
import { makeVisibilityFns } from './visibility.js';

function fakeClient(channel: unknown) {
  return {
    channels: { fetch: vi.fn(async () => channel) },
  } as never;
}

describe('makeVisibilityFns', () => {
  it('edits a per-user overwrite when the channel exists', async () => {
    const edit = vi.fn(async () => {});
    const channel = { permissionOverwrites: { edit, delete: vi.fn() } };
    const { grantView } = makeVisibilityFns(fakeClient(channel));
    await grantView('u1', 'c1');
    expect(edit).toHaveBeenCalledWith('u1', { ViewChannel: true });
  });

  it('no-ops when the channel is missing', async () => {
    const { revokeView } = makeVisibilityFns(fakeClient(null));
    await expect(revokeView('u1', 'gone')).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/discord/visibility.test.ts`
Expected: FAIL — cannot find module `./visibility.js`.

- [ ] **Step 3: Implement `src/discord/visibility.ts`**

```ts
import {
  type Client,
  type GuildBasedChannel,
  PermissionFlagsBits,
} from 'discord.js';

function asGuildChannel(channel: unknown): GuildBasedChannel | null {
  const c = channel as GuildBasedChannel | null;
  return c && 'permissionOverwrites' in c ? c : null;
}

export async function hideChannel(channel: GuildBasedChannel): Promise<void> {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
    ViewChannel: false,
  });
}

export async function grantRoleView(
  channel: GuildBasedChannel,
  roleId: string,
): Promise<void> {
  await channel.permissionOverwrites.edit(roleId, { ViewChannel: true });
}

/** Visibility functions bound to a live client, shaped for MovementDeps. */
export function makeVisibilityFns(client: Client): {
  grantView: (userId: string, channelId: string) => Promise<void>;
  revokeView: (userId: string, channelId: string) => Promise<void>;
} {
  async function resolve(channelId: string): Promise<GuildBasedChannel | null> {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    return asGuildChannel(channel);
  }
  return {
    async grantView(userId, channelId) {
      const channel = await resolve(channelId);
      await channel?.permissionOverwrites.edit(userId, { ViewChannel: true });
    },
    async revokeView(userId, channelId) {
      const channel = await resolve(channelId);
      await channel?.permissionOverwrites.delete(userId).catch(() => {});
    },
  };
}

export { PermissionFlagsBits };
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/discord/visibility.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/discord/visibility.ts src/discord/visibility.test.ts
git commit -m "feat: add channel visibility adapter"
```

---

### Task 11: Error reporter and global handlers

**Files:**
- Create: `src/discord/errorReporter.ts`
- Test: `src/discord/errorReporter.test.ts`

**Interfaces:**
- Consumes: `Db`, `getErrorChannelId`, discord.js `Client`, `EmbedBuilder`.
- Produces: `formatErrorEmbed(context: string, error: unknown): EmbedBuilder`; `reportError(client, db, context, error): Promise<void>` (sends to the configured error channel if set, else logs); `installGlobalHandlers(client, db): void` (wires `process` + client error events through `reportError`, keeping the process alive).

- [ ] **Step 1: Write the failing test** in `src/discord/errorReporter.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setErrorChannelId } from '../db/repositories/config.js';
import { formatErrorEmbed, reportError } from './errorReporter.js';

describe('formatErrorEmbed', () => {
  it('includes the context and the error message', () => {
    const embed = formatErrorEmbed('command:/move', new Error('boom'));
    const json = embed.toJSON();
    expect(json.title).toContain('command:/move');
    expect(JSON.stringify(json)).toContain('boom');
  });
});

describe('reportError', () => {
  it('sends an embed to the configured error channel', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setErrorChannelId(db, 'err1');
    const send = vi.fn(async () => {});
    const client = {
      channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) },
    } as never;
    await reportError(client, db, 'ctx', new Error('x'));
    expect(send).toHaveBeenCalled();
  });

  it('does not throw when no error channel is configured', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const client = { channels: { fetch: vi.fn() } } as never;
    await expect(reportError(client, db, 'ctx', new Error('x'))).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/discord/errorReporter.test.ts`
Expected: FAIL — cannot find module `./errorReporter.js`.

- [ ] **Step 3: Implement `src/discord/errorReporter.ts`**

```ts
import { type Client, EmbedBuilder } from 'discord.js';
import { getErrorChannelId } from '../db/repositories/config.js';
import type { Db } from '../types.js';

export function formatErrorEmbed(context: string, error: unknown): EmbedBuilder {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack ?? '' : '';
  return new EmbedBuilder()
    .setTitle(`⚠️ Error: ${context}`.slice(0, 256))
    .setColor(0xff5555)
    .setDescription(`\`\`\`\n${(stack || message).slice(0, 3800)}\n\`\`\``);
}

export async function reportError(
  client: Client,
  db: Db,
  context: string,
  error: unknown,
): Promise<void> {
  console.error(`[${context}]`, error);
  const channelId = getErrorChannelId(db);
  if (!channelId) return;
  try {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (channel && 'isSendable' in channel && channel.isSendable()) {
      await channel.send({ embeds: [formatErrorEmbed(context, error)] });
    }
  } catch (sendError) {
    console.error('Failed to report error to channel:', sendError);
  }
}

/** Keep the process alive on operational errors; report them. */
export function installGlobalHandlers(client: Client, db: Db): void {
  process.on('unhandledRejection', (reason) => {
    void reportError(client, db, 'unhandledRejection', reason);
  });
  process.on('uncaughtException', (error) => {
    void reportError(client, db, 'uncaughtException', error);
  });
  client.on('error', (error) => {
    void reportError(client, db, 'client.error', error);
  });
  client.on('warn', (info) => console.warn('[client.warn]', info));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/discord/errorReporter.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/discord/errorReporter.ts src/discord/errorReporter.test.ts
git commit -m "feat: add error reporter and global handlers"
```

---

### Task 12: Location sync and channel events

**Files:**
- Create: `src/world/locationSync.ts`
- Test: `src/world/locationSync.test.ts`
- Create: `src/events/channelCreate.ts`
- Create: `src/events/channelUpdate.ts`
- Create: `src/events/channelDelete.ts`

**Interfaces:**
- Consumes: `Db`, locations/players/transits repos, `parseLocationName`, `getWorldCategoryIds`, `getSpawnLocationId`.
- Produces:
  - `syncChannelCreated(db, { id, parentId, name, now }): { registered: boolean; reason?: string }`
  - `syncChannelRenamed(db, { id, parentId, name }): { ok: boolean; reason?: string }`
  - `syncChannelDeleted(db, id): { evacuated: string[] }` (retire location; return user_ids that were force-moved to spawn).

- [ ] **Step 1: Write the failing test** in `src/world/locationSync.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addWorldCategory, setSpawnLocationId } from '../db/repositories/config.js';
import { getLocation, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import {
  syncChannelCreated,
  syncChannelDeleted,
  syncChannelRenamed,
} from './locationSync.js';

function db() {
  const d = new Database(':memory:');
  applySchema(d);
  addWorldCategory(d, 'cat1');
  return d;
}

describe('syncChannelCreated', () => {
  it('registers a well-named channel in a world category', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c1', parentId: 'cat1', name: 'abrogate-tavern', now: 1 });
    expect(res.registered).toBe(true);
    expect(getLocation(d, 'c1')).toMatchObject({ planet: 'abrogate', place: 'tavern' });
  });

  it('ignores channels outside world categories', () => {
    const d = db();
    expect(syncChannelCreated(d, { id: 'c1', parentId: 'other', name: 'abrogate-tavern', now: 1 }).registered).toBe(false);
  });

  it('reports malformed names without registering', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c1', parentId: 'cat1', name: 'lobby', now: 1 });
    expect(res.registered).toBe(false);
    expect(res.reason).toMatch(/name/i);
  });
});

describe('syncChannelDeleted', () => {
  it('retires the location and evacuates players to spawn', () => {
    const d = db();
    upsertLocation(d, { id: 'spawn', planet: 'abrogate', place: 'cell', name: 'abrogate-cell', now: 1 });
    upsertLocation(d, { id: 'c1', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
    setSpawnLocationId(d, 'spawn');
    createPlayer(d, { userId: 'u1', characterName: 'A', species: 's', locationId: 'c1', now: 1 });
    const res = syncChannelDeleted(d, 'c1');
    expect(getLocation(d, 'c1')?.state).toBe('retired');
    expect(res.evacuated).toEqual(['u1']);
    expect(getPlayer(d, 'u1')?.current_location_id).toBe('spawn');
  });
});

describe('syncChannelRenamed', () => {
  it('updates an existing location name', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
    const res = syncChannelRenamed(d, { id: 'c1', parentId: 'cat1', name: 'abrogate-quarry' });
    expect(res.ok).toBe(true);
    expect(getLocation(d, 'c1')?.place).toBe('quarry');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/locationSync.test.ts`
Expected: FAIL — cannot find module `./locationSync.js`.

- [ ] **Step 3: Implement `src/world/locationSync.ts`**

```ts
import { getSpawnLocationId, getWorldCategoryIds } from '../db/repositories/config.js';
import {
  getLocation,
  renameLocation,
  retireLocation,
  upsertLocation,
} from '../db/repositories/locations.js';
import {
  listActivePlayersAt,
  setPlayerLocation,
} from '../db/repositories/players.js';
import { parseLocationName } from '../lib/ids.js';
import type { Db } from '../types.js';

function isWorldCategory(db: Db, parentId: string | null): boolean {
  return parentId != null && getWorldCategoryIds(db).includes(parentId);
}

export function syncChannelCreated(
  db: Db,
  ch: { id: string; parentId: string | null; name: string; now: number },
): { registered: boolean; reason?: string } {
  if (!isWorldCategory(db, ch.parentId)) return { registered: false };
  const parsed = parseLocationName(ch.name);
  if (!parsed) {
    return { registered: false, reason: `Channel name "${ch.name}" is not "planet-place".` };
  }
  upsertLocation(db, { id: ch.id, ...parsed, name: ch.name, now: ch.now });
  return { registered: true };
}

export function syncChannelRenamed(
  db: Db,
  ch: { id: string; parentId: string | null; name: string },
): { ok: boolean; reason?: string } {
  const existing = getLocation(db, ch.id);
  if (!existing) return { ok: false };
  const parsed = parseLocationName(ch.name);
  if (!parsed) {
    return { ok: false, reason: `Channel name "${ch.name}" is not "planet-place".` };
  }
  renameLocation(db, ch.id, { ...parsed, name: ch.name });
  return { ok: true };
}

export function syncChannelDeleted(db: Db, id: string): { evacuated: string[] } {
  const existing = getLocation(db, id);
  if (!existing) return { evacuated: [] };
  const spawn = getSpawnLocationId(db);
  const evacuated: string[] = [];
  for (const player of listActivePlayersAt(db, id)) {
    setPlayerLocation(db, player.user_id, spawn ?? null);
    evacuated.push(player.user_id);
  }
  retireLocation(db, id);
  return { evacuated };
}
```

- [ ] **Step 4: Implement `src/events/channelCreate.ts`**

```ts
import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { reportError } from '../discord/errorReporter.js';
import { getDb } from '../db/connection.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { syncChannelCreated } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelCreate: BotEvent = {
  name: Events.ChannelCreate,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const db = getDb();
    const res = syncChannelCreated(db, {
      id: channel.id,
      parentId: channel.parentId,
      name: channel.name,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(channel);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(channel, gmRoleId);
    } else if (res.reason) {
      await reportError(channel.client, db, 'channelCreate', new Error(res.reason));
    }
  },
};

export default channelCreate;
```

- [ ] **Step 5: Implement `src/events/channelUpdate.ts`**

```ts
import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { hideChannel } from '../discord/visibility.js';
import { getLocation } from '../db/repositories/locations.js';
import { syncChannelCreated, syncChannelRenamed } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelUpdate: BotEvent = {
  name: Events.ChannelUpdate,
  async execute(...args: unknown[]) {
    const next = args[1] as GuildChannel;
    if (next.type !== ChannelType.GuildText) return;
    const db = getDb();
    if (getLocation(db, next.id)) {
      const res = syncChannelRenamed(db, {
        id: next.id,
        parentId: next.parentId,
        name: next.name,
      });
      if (!res.ok && res.reason) {
        await reportError(next.client, db, 'channelUpdate', new Error(res.reason));
      }
      return;
    }
    // A channel newly moved into a world category registers as a location.
    const res = syncChannelCreated(db, {
      id: next.id,
      parentId: next.parentId,
      name: next.name,
      now: Date.now(),
    });
    if (res.registered) await hideChannel(next);
  },
};

export default channelUpdate;
```

- [ ] **Step 6: Implement `src/events/channelDelete.ts`**

```ts
import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { getLocation } from '../db/repositories/locations.js';
import { syncChannelDeleted } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelDelete: BotEvent = {
  name: Events.ChannelDelete,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const db = getDb();
    if (!getLocation(db, channel.id)) return;
    const { evacuated } = syncChannelDeleted(db, channel.id);
    await reportError(
      channel.client,
      db,
      'channelDelete',
      new Error(
        `Location "${channel.name}" was deleted and retired. ` +
          `${evacuated.length} player(s) moved to spawn. ` +
          `Recreate the channel or use /gm location restore.`,
      ),
    );
  },
};

export default channelDelete;
```

> Note: `getDb()`/`initDb()` are the singleton accessors added in Task 2. Tasks 12–15 reference `getDb()`; it already exists by the time these files compile.

- [ ] **Step 7: Run sync tests to verify they pass**

Run: `npm test -- src/world/locationSync.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 8: Commit**

```bash
git add src/world/locationSync.ts src/world/locationSync.test.ts src/events/channelCreate.ts src/events/channelUpdate.ts src/events/channelDelete.ts
git commit -m "feat: add location sync and channel events"
```

---

### Task 13: /register command

**Files:**
- Create: `src/commands/register.ts`
- Test: `src/commands/register.test.ts`

**Interfaces:**
- Consumes: `Db`, species/players/locations/config repos, visibility, `Command`.
- Produces: a pure helper `registerCharacter(db, { userId, name, species, now }): { ok: boolean; message: string; spawnId?: string }` (the command handler calls it, then performs Discord effects). Default export `Command`.

- [ ] **Step 1: Write the failing test** in `src/commands/register.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addSpecies } from '../db/repositories/species.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { registerCharacter } from './register.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  addSpecies(db, 'vulpine');
  upsertLocation(db, { id: 'spawn', planet: 'abrogate', place: 'cell', name: 'abrogate-cell', now: 1 });
  setSpawnLocationId(db, 'spawn');
  return db;
}

describe('registerCharacter', () => {
  it('creates a player at spawn', () => {
    const db = world();
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 });
    expect(res).toMatchObject({ ok: true, spawnId: 'spawn' });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('spawn');
  });

  it('rejects an unknown species', () => {
    const db = world();
    const res = registerCharacter(db, { userId: 'u1', name: 'X', species: 'martian', now: 1 });
    expect(res.ok).toBe(false);
    expect(getPlayer(db, 'u1')).toBeUndefined();
  });

  it('rejects when already registered', () => {
    const db = world();
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 });
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen2', species: 'vulpine', now: 2 });
    expect(res.ok).toBe(false);
  });

  it('rejects when spawn is not configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    addSpecies(db, 'vulpine');
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 });
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/spawn/i);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/register.test.ts`
Expected: FAIL — cannot find module `./register.js`.

- [ ] **Step 3: Implement `src/commands/register.ts`**

```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getLocation } from '../db/repositories/locations.js';
import { getSpawnLocationId } from '../db/repositories/config.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { speciesExists } from '../db/repositories/species.js';
import { makeVisibilityFns } from '../discord/visibility.js';
import type { Command, Db } from '../types.js';

export function registerCharacter(
  db: Db,
  input: { userId: string; name: string; species: string; now: number },
): { ok: boolean; message: string; spawnId?: string } {
  const existing = getPlayer(db, input.userId);
  if (existing && existing.state === 'active') {
    return { ok: false, message: 'You already have a character.' };
  }
  if (!speciesExists(db, input.species)) {
    return { ok: false, message: `Unknown species "${input.species}".` };
  }
  const spawnId = getSpawnLocationId(db);
  if (!spawnId || getLocation(db, spawnId)?.state !== 'active') {
    return { ok: false, message: 'No spawn location is configured. Ask a GM to set one.' };
  }
  createPlayer(db, {
    userId: input.userId,
    characterName: input.name,
    species: input.species,
    locationId: spawnId,
    now: input.now,
  });
  return { ok: true, message: `Welcome, ${input.name}.`, spawnId };
}

const register: Command = {
  data: new SlashCommandBuilder()
    .setName('register')
    .setDescription('Create your character and enter the world.')
    .addStringOption((o) =>
      o.setName('name').setDescription('Your character name').setRequired(true),
    )
    .addStringOption((o) =>
      o
        .setName('species')
        .setDescription('Your species')
        .setRequired(true)
        .setAutocomplete(true),
    ),
  async execute(interaction) {
    const db = getDb();
    const name = interaction.options.getString('name', true);
    const species = interaction.options.getString('species', true);
    const result = registerCharacter(db, {
      userId: interaction.user.id,
      name,
      species,
      now: Date.now(),
    });
    if (!result.ok || !result.spawnId) {
      await interaction.reply({ content: result.message, ephemeral: true });
      return;
    }
    const { grantView } = makeVisibilityFns(interaction.client);
    await grantView(interaction.user.id, result.spawnId);
    await interaction.reply({ content: result.message, ephemeral: true });
  },
};

// Species autocomplete is served by the interactionCreate handler (Task 16).
export default register;
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/commands/register.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/commands/register.ts src/commands/register.test.ts
git commit -m "feat: add /register command"
```

---

### Task 14: /move command

**Files:**
- Create: `src/commands/move.ts`
- Create: `src/discord/movementDeps.ts`
- Test: `src/discord/movementDeps.test.ts`

**Interfaces:**
- Consumes: `getReachable`, `beginTransit`, `makeVisibilityFns`, `MovementDeps`, discord.js components.
- Produces: `buildMovementDeps(client, db): MovementDeps` (real implementation: visibility fns + DM + announce + a module-level timer registry `schedule`/`cancel`). Default export `Command` for `/move`.

- [ ] **Step 1: Write the failing test** in `src/discord/movementDeps.test.ts`

This verifies the timer registry behavior (`schedule` then `cancel` prevents the callback).

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildMovementDeps } from './movementDeps.js';

describe('buildMovementDeps timer registry', () => {
  it('runs a scheduled callback, and cancel stops it', () => {
    vi.useFakeTimers();
    const db = new Database(':memory:');
    applySchema(db);
    const client = { channels: { fetch: vi.fn() }, users: { fetch: vi.fn() } } as never;
    const deps = buildMovementDeps(client, db);

    const ran = vi.fn();
    deps.schedule('u1', 1000, ran);
    deps.cancel('u1');
    vi.advanceTimersByTime(2000);
    expect(ran).not.toHaveBeenCalled();

    const ran2 = vi.fn();
    deps.schedule('u2', 1000, ran2);
    vi.advanceTimersByTime(2000);
    expect(ran2).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/discord/movementDeps.test.ts`
Expected: FAIL — cannot find module `./movementDeps.js`.

- [ ] **Step 3: Implement `src/discord/movementDeps.ts`**

```ts
import type { Client } from 'discord.js';
import type { Db, MovementDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';

const timers = new Map<string, NodeJS.Timeout>();

export function buildMovementDeps(client: Client, db: Db): MovementDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    async dmUser(userId, message) {
      const user = await client.users.fetch(userId).catch(() => null);
      await user?.send(message).catch(() => {});
    },
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await channel.send(message).catch(() => {});
      }
    },
    schedule(userId, delayMs, run) {
      this.cancel(userId);
      timers.set(
        userId,
        setTimeout(() => {
          timers.delete(userId);
          run();
        }, delayMs),
      );
    },
    cancel(userId) {
      const t = timers.get(userId);
      if (t) {
        clearTimeout(t);
        timers.delete(userId);
      }
    },
  };
}
```

- [ ] **Step 4: Implement `src/commands/move.ts`**

```ts
import {
  ActionRowBuilder,
  ComponentType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { getReachable } from '../world/graph.js';
import { beginTransit } from '../world/movement.js';
import type { Command, TravelMethodTuple } from '../types.js';

const METHODS: TravelMethodTuple = ['walk', 'bike', 'vehicle'];

const move: Command = {
  data: new SlashCommandBuilder()
    .setName('move')
    .setDescription('Travel to a connected location.'),
  async execute(interaction) {
    const db = getDb();
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({
        content: 'You must /register and be at a location to move.',
        ephemeral: true,
      });
      return;
    }
    const reachable = getReachable(db, player.current_location_id);
    if (reachable.length === 0) {
      await interaction.reply({ content: 'There is nowhere to go from here.', ephemeral: true });
      return;
    }

    const destSelect = new StringSelectMenuBuilder()
      .setCustomId('move:dest')
      .setPlaceholder('Where to?')
      .addOptions(reachable.map((l) => ({ label: l.name, value: l.id })));
    const methodSelect = new StringSelectMenuBuilder()
      .setCustomId('move:method')
      .setPlaceholder('How?')
      .addOptions(METHODS.map((m) => ({ label: m, value: m })));

    await interaction.reply({
      content: 'Choose a destination and a travel method:',
      ephemeral: true,
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(destSelect),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(methodSelect),
      ],
    });

    const reply = await interaction.fetchReply();
    let destId: string | undefined;
    let method: (typeof METHODS)[number] | undefined;

    const collector = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });

    collector.on('collect', async (i) => {
      if (i.customId === 'move:dest') destId = i.values[0];
      if (i.customId === 'move:method') method = i.values[0] as typeof method;
      await i.deferUpdate();
      if (destId && method) collector.stop('ready');
    });

    collector.on('end', async (_collected, reason) => {
      if (reason !== 'ready' || !destId || !method) {
        await interaction.editReply({ content: 'Move cancelled (timed out).', components: [] });
        return;
      }
      const deps = buildMovementDeps(interaction.client, db);
      const result = await beginTransit(deps, interaction.user.id, destId, method);
      await interaction.editReply({
        content: result.ok ? 'You set off on your journey…' : `Cannot move: ${result.reason}`,
        components: [],
      });
    });
  },
};

export default move;
```

- [ ] **Step 5: Add `TravelMethodTuple` to `src/types.ts`**

```ts
export type TravelMethodTuple = readonly ['walk', 'bike', 'vehicle'];
```

- [ ] **Step 6: Run the movementDeps test to verify it passes**

Run: `npm test -- src/discord/movementDeps.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/commands/move.ts src/discord/movementDeps.ts src/discord/movementDeps.test.ts src/types.ts
git commit -m "feat: add /move command and movement deps"
```

---

### Task 15: /gm command group

**Files:**
- Create: `src/commands/gm.ts`
- Test: `src/commands/gm.test.ts`

**Interfaces:**
- Consumes: config/locations/routes/species/players/transits repos, `getGmRoleId`/`setGmRoleId`, `buildMovementDeps`, discord.js `PermissionFlagsBits`.
- Produces: `isGm(member, db): boolean` (Administrator OR configured GM role); `runBackup(db, dir, now): string` (returns the backup file path; uses `VACUUM INTO`). Default export `Command` for `/gm` with subcommands.

- [ ] **Step 1: Write the failing test** in `src/commands/gm.test.ts`

```ts
import Database from 'better-sqlite3';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { isGm, runBackup } from './gm.js';

describe('isGm', () => {
  const db = new Database(':memory:');
  applySchema(db);
  db.prepare("INSERT INTO config (key, value) VALUES ('gm_role_id', 'gmrole')").run();

  it('allows administrators', () => {
    const member = { permissions: { has: () => true }, roles: { cache: new Map() } } as never;
    expect(isGm(member, db)).toBe(true);
  });
  it('allows the configured GM role', () => {
    const member = { permissions: { has: () => false }, roles: { cache: new Map([['gmrole', {}]]) } } as never;
    expect(isGm(member, db)).toBe(true);
  });
  it('rejects everyone else', () => {
    const member = { permissions: { has: () => false }, roles: { cache: new Map() } } as never;
    expect(isGm(member, db)).toBe(false);
  });
});

describe('runBackup', () => {
  it('writes a backup file via VACUUM INTO', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const dir = mkdtempSync(join(tmpdir(), 'loxbackup-'));
    const path = runBackup(db, dir, 1700000000000);
    expect(existsSync(path)).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/gm.test.ts`
Expected: FAIL — cannot find module `./gm.js`.

- [ ] **Step 3: Implement `src/commands/gm.ts`**

```ts
import { join } from 'node:path';
import {
  type GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import {
  addWorldCategory,
  getGmRoleId,
  removeWorldCategory,
  setErrorChannelId,
  setGmRoleId,
  setSpawnLocationId,
  setTravelDuration,
  type TravelMethod,
} from '../db/repositories/config.js';
import { restoreLocation } from '../db/repositories/locations.js';
import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setRouteDuration, setRouteState } from '../db/repositories/routes.js';
import { addSpecies, removeSpecies } from '../db/repositories/species.js';
import { deleteTransit } from '../db/repositories/transits.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import type { Command, Db } from '../types.js';

export function isGm(member: GuildMember, db: Db): boolean {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  const gmRole = getGmRoleId(db);
  return gmRole != null && member.roles.cache.has(gmRole);
}

export function runBackup(db: Db, dir: string, now: number): string {
  const path = join(dir, `world-${now}.db`);
  db.prepare('VACUUM INTO ?').run(path);
  return path;
}

const gm: Command = {
  data: new SlashCommandBuilder()
    .setName('gm')
    .setDescription('Game-master tools')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommandGroup((g) =>
      g
        .setName('world')
        .setDescription('World categories')
        .addSubcommand((s) =>
          s.setName('add-category').setDescription('Mark a category as a planet')
            .addChannelOption((o) => o.setName('category').setDescription('Category').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('remove-category').setDescription('Unmark a category')
            .addChannelOption((o) => o.setName('category').setDescription('Category').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('config')
        .setDescription('Core settings')
        .addSubcommand((s) =>
          s.setName('spawn').setDescription('Set the spawn location')
            .addChannelOption((o) => o.setName('location').setDescription('Spawn channel').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('error-channel').setDescription('Set the error report channel')
            .addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('gm-role').setDescription('Set the GM role (in addition to admins)')
            .addRoleOption((o) => o.setName('role').setDescription('GM role').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('route')
        .setDescription('Route overrides')
        .addSubcommand((s) =>
          s.setName('cut').setDescription('Cut a connection')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('open').setDescription('Open a special connection')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('duration').setDescription('Override travel seconds for a route')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true))
            .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('species')
        .setDescription('Species list')
        .addSubcommand((s) =>
          s.setName('add').setDescription('Add a species')
            .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('remove').setDescription('Remove a species')
            .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('travel')
        .setDescription('Travel tuning')
        .addSubcommand((s) =>
          s.setName('set-duration').setDescription('Set base seconds for a method')
            .addStringOption((o) => o.setName('method').setDescription('Method').setRequired(true)
              .addChoices({ name: 'walk', value: 'walk' }, { name: 'bike', value: 'bike' }, { name: 'vehicle', value: 'vehicle' }))
            .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true))),
    )
    .addSubcommand((s) =>
      s.setName('restore').setDescription('Restore a retired location')
        .addChannelOption((o) => o.setName('location').setDescription('Channel').setRequired(true)))
    .addSubcommand((s) =>
      s.setName('move').setDescription('Force-move a player to a location')
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
        .addChannelOption((o) => o.setName('location').setDescription('Destination').setRequired(true)))
    .addSubcommand((s) => s.setName('backup').setDescription('Write a database backup file')),
  async execute(interaction) {
    const db = getDb();
    const member = interaction.member as GuildMember | null;
    if (!member || !isGm(member, db)) {
      await interaction.reply({ content: 'GM only.', ephemeral: true });
      return;
    }
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    let message = 'Done.';

    if (group === 'world') {
      const cat = interaction.options.getChannel('category', true);
      if (sub === 'add-category') addWorldCategory(db, cat.id);
      else removeWorldCategory(db, cat.id);
    } else if (group === 'config') {
      if (sub === 'spawn') setSpawnLocationId(db, interaction.options.getChannel('location', true).id);
      else if (sub === 'error-channel') setErrorChannelId(db, interaction.options.getChannel('channel', true).id);
      else setGmRoleId(db, interaction.options.getRole('role', true).id);
    } else if (group === 'route') {
      const a = interaction.options.getChannel('a', true).id;
      const b = interaction.options.getChannel('b', true).id;
      if (sub === 'cut') setRouteState(db, a, b, 'cut');
      else if (sub === 'open') setRouteState(db, a, b, 'open');
      else setRouteDuration(db, a, b, interaction.options.getInteger('seconds', true));
    } else if (group === 'species') {
      const name = interaction.options.getString('name', true);
      if (sub === 'add') addSpecies(db, name);
      else removeSpecies(db, name);
    } else if (group === 'travel') {
      setTravelDuration(db, interaction.options.getString('method', true) as TravelMethod, interaction.options.getInteger('seconds', true));
    } else if (sub === 'restore') {
      restoreLocation(db, interaction.options.getChannel('location', true).id);
    } else if (sub === 'move') {
      const target = interaction.options.getUser('player', true);
      const destId = interaction.options.getChannel('location', true).id;
      const player = getPlayer(db, target.id);
      if (!player || player.state !== 'active') {
        message = 'That user has no active character.';
      } else {
        const deps = buildMovementDeps(interaction.client, db);
        deps.cancel(target.id);
        deleteTransit(db, target.id);
        if (player.current_location_id) {
          await deps.revokeView(target.id, player.current_location_id);
        }
        await deps.grantView(target.id, destId);
        setPlayerLocation(db, target.id, destId);
        message = `Moved ${player.character_name} to <#${destId}>.`;
      }
    } else if (sub === 'backup') {
      message = `Backup written: ${runBackup(db, 'data/backups', Date.now())}`;
    }

    await interaction.reply({ content: message, ephemeral: true });
  },
};

export default gm;
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/commands/gm.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts src/commands/gm.test.ts
git commit -m "feat: add /gm command group"
```

---

### Task 16: Wire the bot together (DB singleton, startup, events, intents)

**Files:**
- Modify: `src/lib/env.ts` (add `DATABASE_PATH`)
- Modify: `src/index.ts` (init DB, intents, global handlers)
- Modify: `src/events/ready.ts` (reconcile transits + GM role view)
- Modify: `src/events/interactionCreate.ts` (handle `/register` species autocomplete)
- Create: `src/events/guildMemberRemove.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: everything above.
- Produces: `initDb(path)`/`getDb()` singleton.

- [ ] **Step 1: Add `DATABASE_PATH` to `src/lib/env.ts`**

In the exported `env` object add:
```ts
  DATABASE_PATH: process.env.DATABASE_PATH ?? 'data/world.db',
```

- [ ] **Step 2: Update `src/index.ts`** to initialize the DB, request intents, and install handlers

```ts
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { initDb } from './db/connection.js';
import { installGlobalHandlers } from './discord/errorReporter.js';
import { env } from './lib/env.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadEvents } from './lib/loadEvents.js';
import type { BotClient } from './types.js';

async function main(): Promise<void> {
  const db = initDb(env.DATABASE_PATH);

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
    ],
  }) as BotClient;

  client.commands = new Collection();
  for (const command of await loadCommands()) {
    client.commands.set(command.data.name, command);
  }

  await loadEvents(client);
  installGlobalHandlers(client, db);
  await client.login(env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Failed to start loxbot:', error);
  process.exit(1);
});
```

- [ ] **Step 3: Update `src/events/ready.ts`** to reconcile transits on startup

```ts
import { Events, type Client } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { reconcile } from '../world/movement.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true>;
    console.log(`✅ Logged in as ${client.user.tag}`);
    const db = getDb();
    await reconcile(buildMovementDeps(client, db));
  },
};

export default ready;
```

- [ ] **Step 4: Update `src/events/interactionCreate.ts`** to serve `/register` species autocomplete

Add, before the existing `isChatInputCommand` guard:
```ts
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'register') {
        const { getDb } = await import('../db/connection.js');
        const { listSpecies } = await import('../db/repositories/species.js');
        const focused = interaction.options.getFocused().toLowerCase();
        const choices = listSpecies(getDb())
          .filter((s) => s.includes(focused))
          .slice(0, 25)
          .map((s) => ({ name: s, value: s }));
        await interaction.respond(choices);
      }
      return;
    }
```

- [ ] **Step 5: Create `src/events/guildMemberRemove.ts`**

```ts
import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { getPlayer, retirePlayer } from '../db/repositories/players.js';
import { deleteTransit, getTransit } from '../db/repositories/transits.js';
import type { BotEvent } from '../lib/loadEvents.js';

const guildMemberRemove: BotEvent = {
  name: Events.GuildMemberRemove,
  async execute(...args: unknown[]) {
    const member = args[0] as GuildMember | PartialGuildMember;
    const db = getDb();
    if (!getPlayer(db, member.id)) return;
    if (getTransit(db, member.id)) {
      buildMovementDeps(member.client, db).cancel(member.id);
      deleteTransit(db, member.id);
    }
    retirePlayer(db, member.id);
  },
};

export default guildMemberRemove;
```

- [ ] **Step 6: Build, typecheck, lint, and run the full test suite**

Run:
```bash
npm run build && npm run lint && npm test
```
Expected: build clean, lint clean, all tests PASS.

- [ ] **Step 7: Update `README.md`** — add a "Game (Phase 1)" section documenting: marking world categories, setting spawn/error-channel, `/register`, `/move`, the `/gm` commands, the `DATABASE_PATH` env var, backups (`/gm backup` + copying `data/world.db`), and running under systemd/pm2 for auto-restart (note transit state is reconciled on the next start). Also note the **GuildMembers privileged intent** must be enabled in the Developer Portal.

```markdown
## Game (Phase 1: Living World Core)

loxbot runs a navigable world. World channels live in **categories** you mark as
planets; the bot auto-detects channels named `planet-place` (e.g. `abrogate-tavern`)
created inside them, hides them, and tracks players moving between them.

### GM setup
1. Enable the **Server Members Intent** for the bot in the Developer Portal.
2. `/gm world add-category category:<your planet category>`
3. Create channels named `planet-place` inside it (the bot registers them).
4. `/gm config spawn location:<a channel>` and `/gm config error-channel channel:<a channel>`
5. `/gm species add name:<species>` for each playable species.

### Playing
- `/register name:<name> species:<species>` — create your character at spawn.
- `/move` — pick a connected destination and a travel method; you "travel" for a
  time, then the destination channel appears for you.

### GM tools
`/gm route cut|open|duration`, `/gm travel set-duration`, `/gm species add|remove`,
`/gm restore`, `/gm backup`.

### Data & reliability
- All state is in a single SQLite file (`DATABASE_PATH`, default `data/world.db`).
  Back up with `/gm backup` or by copying the file.
- Errors are reported to the configured error channel; the bot keeps running.
- Run under **systemd** or **pm2** so a hard crash auto-restarts; in-flight travel
  is reconciled on the next startup.
```

- [ ] **Step 8: Commit**

```bash
git add src/lib/env.ts src/index.ts src/events/ready.ts src/events/interactionCreate.ts src/events/guildMemberRemove.ts README.md
git commit -m "feat: wire up db, startup reconciliation, intents, and member departure"
```

---

## Deployment note

After deploying, run `npm run deploy` to register the new `/register`, `/move`, and
`/gm` commands with Discord (guild-scoped via `GUILD_ID` for instant availability).

## Phase 1 acceptance

- A GM can mark a category, create `planet-place` channels (auto-hidden), set spawn
  and a species list.
- A player can `/register` (placed at spawn, sees only spawn) and `/move` between
  same-planet locations, experiencing travel time as the old channel disappears and
  the new one appears.
- Deleting a world channel retires the location and evacuates occupants to spawn
  with a GM warning.
- Restarting the bot strands no one mid-travel.
- All domain logic is covered by passing unit tests against in-memory SQLite.
```
