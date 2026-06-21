# Map System (Phase 2B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a private fog-of-war `/map` to loxbot — players know only locations they've discovered (arrival reveals a location + its topological neighbors, permanently), rendered grouped-by-planet with weather-adjusted travel times for immediate neighbors and per-location detail gated by the Phase 2A `discovery_modifier`.

**Architecture:** Pure core (`world/discovery.ts`, `world/mapView.ts`, a new repository) with no discord.js, unit-tested against in-memory SQLite; a thin `/map` command DMs the rendered text. A small graph refactor extracts `getNeighbors` (pure topology) and rebases the existing `getReachable` on it.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` modules must NOT import discord.js. Time is injected (`now: number`) where logic depends on it (for deterministic tests).
- Discovery is **deterministic** and **permanent**: arrival reveals self + `getNeighbors` (topology, weather-ignored). Never removed.
- Map detail is **two tiers** (`clear`/`murky`), gated by each location's own current weather `discovery_modifier` vs config `map_detail_threshold` (default 0.5). The player's current location is always `clear`.
- Travel times appear ONLY for locations adjacent to the player's current location, are weather-adjusted (`computeDuration`), and render `blocked` when a blocking condition is in effect at either endpoint.
- SQLite is the source of truth; the build excludes `*.test.ts` from `tsc`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/repositories/
    playerDiscoveries.ts   (new) per-player fog-of-war storage
  world/
    graph.ts               (modify) extract getNeighbors; rebase getReachable on it
    discovery.ts           (new) recordDiscovery (self + neighbors)
    mapView.ts             (new) buildMapModel + renderMapText (pure)
    movement.ts            (modify) record discovery on arrival
  commands/
    map.ts                 (new) /map — DM with ephemeral fallback
    register.ts            (modify) record discovery at spawn
    gm.ts                  (modify) record discovery on /gm move; add /gm map detail-threshold
  types.ts                 (modify) MapModel / MapEntry / MapPlanet
README.md                 (modify) Map section
```

---

### Task 1: Player discoveries repository

**Files:**
- Create: `src/db/repositories/playerDiscoveries.ts`
- Test: `src/db/repositories/playerDiscoveries.test.ts`
- Modify: `src/db/schema.ts`

**Interfaces:**
- Consumes: `Db`, `applySchema`.
- Produces: `addDiscovery(db, userId, locationId, now): void` (idempotent), `hasDiscovery(db, userId, locationId): boolean`, `listDiscoveries(db, userId): string[]` (location ids).

- [ ] **Step 1: Add the table to `src/db/schema.ts`**

Append to the `SCHEMA` string (before the closing backtick):
```sql
CREATE TABLE IF NOT EXISTS player_discoveries (
  user_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  discovered_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, location_id)
);
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/playerDiscoveries.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addDiscovery, hasDiscovery, listDiscoveries } from './playerDiscoveries.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('playerDiscoveries repo', () => {
  it('records and lists discoveries per user', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    addDiscovery(db, 'u1', 'loc2', 100);
    addDiscovery(db, 'u2', 'loc3', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['loc1', 'loc2']);
    expect(listDiscoveries(db, 'u2')).toEqual(['loc3']);
  });

  it('hasDiscovery reflects state', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    expect(hasDiscovery(db, 'u1', 'loc1')).toBe(true);
    expect(hasDiscovery(db, 'u1', 'loc2')).toBe(false);
  });

  it('addDiscovery is idempotent and preserves the first timestamp', () => {
    const db = freshDb();
    addDiscovery(db, 'u1', 'loc1', 100);
    addDiscovery(db, 'u1', 'loc1', 200);
    expect(listDiscoveries(db, 'u1')).toEqual(['loc1']);
    const row = db.prepare('SELECT discovered_at FROM player_discoveries WHERE user_id = ? AND location_id = ?').get('u1', 'loc1') as { discovered_at: number };
    expect(row.discovered_at).toBe(100);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/playerDiscoveries.test.ts`
Expected: FAIL — cannot find module `./playerDiscoveries.js`.

- [ ] **Step 4: Implement `src/db/repositories/playerDiscoveries.ts`**

```ts
import type { Db } from '../../types.js';

export function addDiscovery(db: Db, userId: string, locationId: string, now: number): void {
  db.prepare(
    `INSERT INTO player_discoveries (user_id, location_id, discovered_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, location_id) DO NOTHING`,
  ).run(userId, locationId, now);
}

export function hasDiscovery(db: Db, userId: string, locationId: string): boolean {
  return (
    db.prepare('SELECT 1 FROM player_discoveries WHERE user_id = ? AND location_id = ?').get(userId, locationId) !==
    undefined
  );
}

export function listDiscoveries(db: Db, userId: string): string[] {
  return db
    .prepare('SELECT location_id FROM player_discoveries WHERE user_id = ?')
    .all(userId)
    .map((r) => (r as { location_id: string }).location_id);
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/playerDiscoveries.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/schema.ts src/db/repositories/playerDiscoveries.ts src/db/repositories/playerDiscoveries.test.ts
git commit -m "feat: add player discoveries repository and table"
```

---

### Task 2: Extract `getNeighbors`; rebase `getReachable`

**Files:**
- Modify: `src/world/graph.ts`
- Test: `src/world/graphNeighbors.test.ts`

**Interfaces:**
- Consumes: `getLocation`, `listActiveLocationsByPlanet`, `getRoute`, `listRoutesFor`, `locationBlocks`, `LocationRow`.
- Produces: `getNeighbors(db, fromId): LocationRow[]` (topology only — active same-planet not-cut + open routes, weather ignored). `getReachable` keeps its exact existing behavior, now implemented as `getNeighbors` minus weather (origin-blocked → `[]`, drop weather-blocked destinations). `computeDuration` unchanged.

- [ ] **Step 1: Write the failing test** in `src/world/graphNeighbors.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { setRouteState } from '../db/repositories/routes.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { getNeighbors, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  return db;
}

describe('getNeighbors (topology, weather-ignored)', () => {
  it('returns same-planet active locations', () => {
    const db = world();
    expect(getNeighbors(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });
  it('excludes cut routes and retired locations', () => {
    const db = world();
    setRouteState(db, '1', '2', 'cut');
    retireLocation(db, '3');
    expect(getNeighbors(db, '1')).toEqual([]);
  });
  it('includes a weather-blocked neighbor (weather is ignored for topology)', () => {
    const db = world();
    upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, '2', 'blizzard', 1);
    expect(getNeighbors(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
    // but getReachable still excludes the blocked one:
    expect(getReachable(db, '1').map((l) => l.id)).toEqual(['3']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/graphNeighbors.test.ts`
Expected: FAIL — `getNeighbors` is not exported.

- [ ] **Step 3: Refactor `src/world/graph.ts`**

Replace the body of `getReachable` and add `getNeighbors`. The final shape:
```ts
/** Active locations adjacent by topology (same-planet not-cut + open routes). Weather is ignored. */
export function getNeighbors(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];

  const neighbors = new Map<string, LocationRow>();
  for (const loc of listActiveLocationsByPlanet(db, from.planet)) {
    if (loc.id === fromId) continue;
    const route = getRoute(db, fromId, loc.id);
    if (!route || route.state !== 'cut') neighbors.set(loc.id, loc);
  }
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
```
Keep all existing imports (`getLocation`, `listActiveLocationsByPlanet`, `getRoute`, `listRoutesFor`, `locationBlocks`, `worstMultiplier`, types) and the unchanged `computeDuration`. Ensure no import becomes unused.

- [ ] **Step 4: Run to verify it passes (new + existing graph tests)**

Run: `npm test -- src/world/graphNeighbors.test.ts src/world/graph.test.ts src/world/graphWeather.test.ts`
Expected: PASS (new 3 + all existing graph/weather-graph tests unchanged).

- [ ] **Step 5: Commit**

```bash
git add src/world/graph.ts src/world/graphNeighbors.test.ts
git commit -m "refactor: extract getNeighbors and rebase getReachable on it"
```

---

### Task 3: Discovery recorder

**Files:**
- Create: `src/world/discovery.ts`
- Test: `src/world/discovery.test.ts`

**Interfaces:**
- Consumes: `getNeighbors` (Task 2), `addDiscovery`/`listDiscoveries` (Task 1).
- Produces: `recordDiscovery(db, userId, locationId, now): void` — records `locationId` and each `getNeighbors(locationId)`, idempotently.

- [ ] **Step 1: Write the failing test** in `src/world/discovery.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { setRouteState } from '../db/repositories/routes.js';
import { listDiscoveries } from '../db/repositories/playerDiscoveries.js';
import { recordDiscovery } from './discovery.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  return db;
}

describe('recordDiscovery', () => {
  it('records the location and its topological neighbors', () => {
    const db = world();
    recordDiscovery(db, 'u1', '1', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2', '3']);
  });
  it('does not reveal beyond neighbors (no multi-hop in one call)', () => {
    const db = world();
    // cut 1<->3 so 3 is not a neighbor of 1
    setRouteState(db, '1', '3', 'cut');
    recordDiscovery(db, 'u1', '1', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2']);
  });
  it('is idempotent', () => {
    const db = world();
    recordDiscovery(db, 'u1', '1', 100);
    recordDiscovery(db, 'u1', '1', 200);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2', '3']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/discovery.test.ts`
Expected: FAIL — cannot find module `./discovery.js`.

- [ ] **Step 3: Implement `src/world/discovery.ts`**

```ts
import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import type { Db } from '../types.js';
import { getNeighbors } from './graph.js';

/** Mark a location and its topological neighbors discovered for a player (permanent, idempotent). */
export function recordDiscovery(db: Db, userId: string, locationId: string, now: number): void {
  addDiscovery(db, userId, locationId, now);
  for (const nbr of getNeighbors(db, locationId)) {
    addDiscovery(db, userId, nbr.id, now);
  }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/discovery.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/discovery.ts src/world/discovery.test.ts
git commit -m "feat: add discovery recorder (self + neighbors)"
```

---

### Task 4: Map model + renderer

**Files:**
- Create: `src/world/mapView.ts`
- Test: `src/world/mapView.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `getPlayer`, `getTransit`, `getLocation`, `listDiscoveries`, `getNeighbors`, `computeDuration`, `conditionFor` (weatherEffects), `getConfig`, `TravelMethod`.
- Produces: in `src/types.ts` the `MapEntry`/`MapPlanet`/`MapModel` types; in `mapView.ts` `buildMapModel(db, userId, now): MapModel | null` (null if no active player) and `renderMapText(model): string`.

- [ ] **Step 1: Add types to `src/types.ts`**

```ts
export interface MapEntry {
  id: string;
  place: string;
  name: string;
  isCurrent: boolean;
  detail: 'clear' | 'murky';
  weather: { name: string; emoji: string } | null;
  travel: { method: string; seconds: number }[] | 'blocked' | null;
}
export interface MapPlanet {
  planet: string;
  entries: MapEntry[];
}
export interface MapModel {
  characterName: string;
  species: string;
  currentLocationName: string | null;
  inTransitToName: string | null;
  arrivingInSeconds: number | null;
  planets: MapPlanet[];
}
```

- [ ] **Step 2: Write the failing test** in `src/world/mapView.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import { buildMapModel, renderMapText } from './mapView.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 't', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: 'm', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  upsertLocation(db, { id: 'k', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 1 });
  createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 't', now: 1 });
  // discovered: tavern (current), mine (neighbor same planet), dock (far)
  addDiscovery(db, 'u1', 't', 1);
  addDiscovery(db, 'u1', 'm', 1);
  addDiscovery(db, 'u1', 'k', 1);
  return db;
}

describe('buildMapModel', () => {
  it('returns null for a non-registered user', () => {
    const db = world();
    expect(buildMapModel(db, 'nobody', 1000)).toBeNull();
  });

  it('groups discovered locations by planet and marks current', () => {
    const db = world();
    const model = buildMapModel(db, 'u1', 1000)!;
    expect(model.characterName).toBe('Loxen');
    expect(model.currentLocationName).toBe('abrogate-tavern');
    const abrogate = model.planets.find((p) => p.planet === 'abrogate')!;
    expect(abrogate.entries.find((e) => e.id === 't')!.isCurrent).toBe(true);
    // mine is a same-planet neighbor → has travel times, default walk 60
    const mine = abrogate.entries.find((e) => e.id === 'm')!;
    expect(Array.isArray(mine.travel)).toBe(true);
    expect((mine.travel as { method: string; seconds: number }[]).some((t) => t.method === 'walk' && t.seconds === 60)).toBe(true);
    // kepler-dock is far (different planet, not a neighbor) → no travel
    const dock = model.planets.find((p) => p.planet === 'kepler')!.entries.find((e) => e.id === 'k')!;
    expect(dock.travel).toBeNull();
  });

  it('marks a location murky when its weather discovery_modifier is below threshold', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 0.3, description: '' });
    setLocationWeather(db, 'm', 'storm', 1); // mine is stormy, modifier 0.3 < default 0.5
    const model = buildMapModel(db, 'u1', 1000)!;
    const mine = model.planets.find((p) => p.planet === 'abrogate')!.entries.find((e) => e.id === 'm')!;
    expect(mine.detail).toBe('murky');
    expect(mine.weather).toBeNull();
  });

  it('renders blocked travel for a blocking-weather neighbor', () => {
    const db = world();
    upsertCondition(db, { name: 'blizzard', emoji: '❄', travel_multiplier: 1, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'm', 'blizzard', 1);
    const model = buildMapModel(db, 'u1', 1000)!;
    const mine = model.planets.find((p) => p.planet === 'abrogate')!.entries.find((e) => e.id === 'm')!;
    expect(mine.travel).toBe('blocked');
  });

  it('reports in-transit status', () => {
    const db = world();
    // put the player in transit: null location + a transit row
    db.prepare('UPDATE players SET current_location_id = NULL WHERE user_id = ?').run('u1');
    db.prepare('INSERT INTO transits (user_id, from_id, to_id, method, depart_at, arrive_at) VALUES (?,?,?,?,?,?)').run('u1', 't', 'm', 'walk', 0, 5000);
    const model = buildMapModel(db, 'u1', 1000)!;
    expect(model.currentLocationName).toBeNull();
    expect(model.inTransitToName).toBe('abrogate-mine');
    expect(model.arrivingInSeconds).toBe(4); // (5000-1000)/1000
  });
});

describe('renderMapText', () => {
  it('renders planet groups, the you-marker, and status', () => {
    const db = world();
    const text = renderMapText(buildMapModel(db, 'u1', 1000)!);
    expect(text).toContain('ABROGATE');
    expect(text).toContain('KEPLER');
    expect(text).toContain('(you)');
    expect(text).toMatch(/Loxen/);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/mapView.test.ts`
Expected: FAIL — cannot find module `./mapView.js`.

- [ ] **Step 4: Implement `src/world/mapView.ts`**

```ts
import { getConfig } from '../db/repositories/config.js';
import type { TravelMethod } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { listDiscoveries } from '../db/repositories/playerDiscoveries.js';
import { getTransit } from '../db/repositories/transits.js';
import type { Db, MapEntry, MapModel, MapPlanet } from '../types.js';
import { computeDuration, getNeighbors } from './graph.js';
import { conditionFor, locationBlocks } from './weatherEffects.js';

const METHODS: TravelMethod[] = ['walk', 'bike', 'vehicle'];
const DEFAULT_THRESHOLD = 0.5;

export function buildMapModel(db: Db, userId: string, now: number): MapModel | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return null;

  const threshold = Number(getConfig(db, 'map_detail_threshold') ?? DEFAULT_THRESHOLD);
  const current = player.current_location_id;
  const neighborIds = new Set(current ? getNeighbors(db, current).map((l) => l.id) : []);

  const byPlanet = new Map<string, MapEntry[]>();
  for (const id of listDiscoveries(db, userId)) {
    const loc = getLocation(db, id);
    if (!loc || loc.state !== 'active') continue; // skip retired/deleted

    const isCurrent = id === current;
    const cond = conditionFor(db, id);
    const detail: 'clear' | 'murky' =
      isCurrent || !cond || cond.discovery_modifier >= threshold ? 'clear' : 'murky';
    const weather = detail === 'clear' && cond ? { name: cond.name, emoji: cond.emoji } : null;

    let travel: MapEntry['travel'] = null;
    if (current && neighborIds.has(id)) {
      travel =
        locationBlocks(db, current) || locationBlocks(db, id)
          ? 'blocked'
          : METHODS.map((method) => ({ method, seconds: computeDuration(db, current, id, method) }));
    }

    const entry: MapEntry = { id, place: loc.place, name: loc.name, isCurrent, detail, weather, travel };
    const list = byPlanet.get(loc.planet) ?? [];
    list.push(entry);
    byPlanet.set(loc.planet, list);
  }

  const planets: MapPlanet[] = [...byPlanet.entries()]
    .map(([planet, entries]) => ({ planet, entries: entries.sort((a, b) => a.place.localeCompare(b.place)) }))
    .sort((a, b) => a.planet.localeCompare(b.planet));

  const transit = getTransit(db, userId);
  const transitTo = transit ? getLocation(db, transit.to_id) : undefined;

  return {
    characterName: player.character_name,
    species: player.species,
    currentLocationName: current ? (getLocation(db, current)?.name ?? null) : null,
    inTransitToName: transitTo?.name ?? null,
    arrivingInSeconds: transit ? Math.max(0, Math.round((transit.arrive_at - now) / 1000)) : null,
    planets,
  };
}

function renderEntry(e: MapEntry): string {
  const marker = e.isCurrent ? '📍' : e.travel ? '•' : ' ';
  const parts: string[] = [`${marker} ${e.place}${e.isCurrent ? ' (you)' : ''}`];
  if (e.travel === 'blocked') parts.push('blocked by weather');
  else if (e.travel) parts.push(e.travel.map((t) => `${t.method} ${t.seconds}s`).join(' · '));
  if (e.detail === 'murky') parts.push('conditions unknown');
  else if (e.weather) parts.push(`${e.weather.emoji} ${e.weather.name}`.trim());
  return parts.join(' — ');
}

export function renderMapText(model: MapModel): string {
  const lines: string[] = [`🗺️ ${model.characterName}'s Map (${model.species})`, ''];
  for (const planet of model.planets) {
    lines.push(`— ${planet.planet.toUpperCase()} —`);
    for (const entry of planet.entries) lines.push(renderEntry(entry));
    lines.push('');
  }
  if (model.inTransitToName) {
    lines.push(`In transit to ${model.inTransitToName} (~${model.arrivingInSeconds}s)`);
  } else {
    lines.push(`At: ${model.currentLocationName ?? 'nowhere'}`);
  }
  return lines.join('\n');
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/mapView.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add src/world/mapView.ts src/world/mapView.test.ts src/types.ts
git commit -m "feat: add map model builder and text renderer"
```

---

### Task 5: /map command

**Files:**
- Create: `src/commands/map.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `recordDiscovery`, `buildMapModel`, `renderMapText`, `Command`.
- Produces: default-export `Command` for `/map`.

- [ ] **Step 1: Implement `src/commands/map.ts`**

(This command is a thin Discord adapter over the tested pure core — its logic is verified by build + manual test, consistent with the project's other command handlers. No unit test file.)

```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { recordDiscovery } from '../world/discovery.js';
import { buildMapModel, renderMapText } from '../world/mapView.js';
import type { Command } from '../types.js';

const map: Command = {
  data: new SlashCommandBuilder().setName('map').setDescription('View your private map of the world.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to /register a character first.', ephemeral: true });
      return;
    }
    // Defensive: ensure the current location + neighbors are on the map.
    if (player.current_location_id) {
      recordDiscovery(db, userId, player.current_location_id, Date.now());
    }
    const model = buildMapModel(db, userId, Date.now());
    if (!model) {
      await interaction.reply({ content: 'You need to /register a character first.', ephemeral: true });
      return;
    }
    const text = renderMapText(model);

    try {
      const user = await interaction.client.users.fetch(userId);
      await user.send(text);
      await interaction.reply({ content: '📬 Sent your map by DM.', ephemeral: true });
    } catch {
      await interaction.reply({ content: `${text}\n\n_(Your DMs are closed, so here it is.)_`, ephemeral: true });
    }
  },
};

export default map;
```

> Note: a very large discovered world could exceed Discord's 2000-char message limit; pagination is deferred (the Phase 2 world is small). The ephemeral fallback shares the same text.

- [ ] **Step 2: Build and lint**

Run: `npm run build && npm run lint`
Expected: clean (the command compiles; no unused imports).

- [ ] **Step 3: Commit**

```bash
git add src/commands/map.ts
git commit -m "feat: add /map command (DM with ephemeral fallback)"
```

---

### Task 6: Wire discovery hooks, GM threshold setter, and docs

**Files:**
- Modify: `src/world/movement.ts` (record discovery on arrival)
- Modify: `src/commands/register.ts` (record discovery at spawn)
- Modify: `src/commands/gm.ts` (record discovery on /gm move; add /gm map detail-threshold)
- Modify: `README.md`

**Interfaces:**
- Consumes: `recordDiscovery`, `setConfig`.

- [ ] **Step 1: Record discovery on arrival in `src/world/movement.ts`**

In `completeTransit`, after `setPlayerLocation(db, userId, transit.to_id)` and the transit delete (inside or right after the transaction, before the Discord effects), add a discovery record. Add the import:
```ts
import { recordDiscovery } from './discovery.js';
```
and in `completeTransit`, after the DB transaction that sets location + deletes transit, add:
```ts
  recordDiscovery(db, userId, transit.to_id, deps.now());
```
(Place it after the transaction block and before `await deps.grantView(...)`. `db` and `deps.now()` are already in scope.)

- [ ] **Step 2: Record discovery at spawn in `src/commands/register.ts`**

In the command's `execute`, after the successful `grantView(interaction.user.id, result.spawnId!)` call, add:
```ts
    const { recordDiscovery } = await import('../world/discovery.js');
    recordDiscovery(getDb(), interaction.user.id, result.spawnId!, Date.now());
```
(Use a static import at the top instead if you prefer: `import { recordDiscovery } from '../world/discovery.js';` and `import { getDb } from '../db/connection.js';` — `getDb` is already imported in this file. Prefer the static import; only ensure no unused import results.)

- [ ] **Step 3: Record discovery on `/gm move` and add `/gm map detail-threshold` in `src/commands/gm.ts`**

Add imports (with `.js`, only if not already present):
```ts
import { recordDiscovery } from '../world/discovery.js';
```
(`setConfig` is already imported from `../db/repositories/config.js` since Phase 2A; if not, add it to that import.)

In the `/gm move` branch, after `setPlayerLocation(db, target.id, destId)` and the view grant, add:
```ts
        recordDiscovery(db, target.id, destId, Date.now());
```

Add a `map` subcommand group to the `/gm` builder chain:
```ts
    .addSubcommandGroup((g) =>
      g.setName('map').setDescription('Map settings')
        .addSubcommand((s) => s.setName('detail-threshold').setDescription('Set the weather detail threshold (0..1)')
          .addNumberOption((o) => o.setName('value').setDescription('0..1').setRequired(true))))
```

Add the dispatch branch (alongside the other `else if (group === ...)` branches):
```ts
    } else if (group === 'map') {
      const value = interaction.options.getNumber('value', true);
      setConfig(db, 'map_detail_threshold', String(value));
      message = `Map detail threshold set to ${value}.`;
    }
```

- [ ] **Step 4: Build, lint, and run the whole suite**

Run:
```bash
npm run build && npm run lint && npm test
```
Expected: build clean, lint clean, all tests PASS (Phase 1 + 2A + the new Map tests).

- [ ] **Step 5: Update `README.md`** — add a "Map (Phase 2B)" subsection under the Game section:

```markdown
### Map (Phase 2B)

`/map` shows your private, fog-of-war map by DM (or ephemerally if your DMs are
closed). You only know locations you've **discovered**: arriving anywhere reveals
that location and its immediate neighbors, permanently. The map is grouped by planet,
marks where you are, and shows weather-adjusted travel times for places you can reach
right now (or "blocked by weather").

Weather affects how clearly you can read a place: a location whose current weather has
a low `discovery_modifier` shows as "conditions unknown" until conditions improve. GMs
tune the cutoff with `/gm map detail-threshold value:<0..1>` (default 0.5).
```

- [ ] **Step 6: Commit**

```bash
git add src/world/movement.ts src/commands/register.ts src/commands/gm.ts README.md
git commit -m "feat: wire discovery on arrival/register/gm-move; add /gm map detail-threshold"
```

---

## Deployment note

After deploying, run `npm run deploy` to register the new `/map` command and the
`/gm map` subcommand with Discord.

## Phase 2B acceptance

- A registered player's `/map` shows only discovered locations, grouped by planet, with
  their current location marked and a status line (or in-transit status).
- Arriving at a location (or registering, or being `/gm move`d) permanently reveals it
  and its topological neighbors; a weather-blocked neighbor is still discovered.
- Immediate neighbors show weather-adjusted travel times, or "blocked by weather".
- A discovered location whose weather `discovery_modifier` is below the threshold reads
  "conditions unknown"; the current location is always full detail.
- The map is delivered by DM, falling back to an ephemeral reply when DMs are closed.
- `getReachable` behavior is unchanged; all prior tests still pass. New pure logic is
  covered by unit tests against in-memory SQLite.
```
