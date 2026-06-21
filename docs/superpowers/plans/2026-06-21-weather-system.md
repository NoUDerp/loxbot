# Weather System (Phase 2A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-location, biome-driven Markov weather to loxbot — restart-safe, locale-appropriate, affecting travel now (worst-of origin/destination), with combat/loot modifier hooks stored for later phases — plus GM terraforming and bot-reported display.

**Architecture:** Pure domain logic (`src/world/weather.ts`, `weatherEffects.ts`) with no discord.js, tested against in-memory SQLite with an injected `rng`. The weather scheduler drives display via an injected `WeatherDeps.onChange`; Discord effects live behind `src/discord/weatherDisplay.ts`. Weather state is DB-truth and the interval is reconstructed on `ready`, mirroring Phase 1's transit reconciliation.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- All env access via `src/lib/env.ts`; all runtime/game config via the `config` repository.
- `src/world/*` modules must NOT import discord.js. Randomness is injected as `rng(): number` in `[0,1)` (bot passes `Math.random`; tests pass a stub).
- Weather is **per-location** (each location may have a `biome`; null biome = no weather).
- Transitions are a **per-biome weighted Markov step** with base-weight fallback.
- Travel effect = **worst of origin and destination**: duration × `max(originMult, destMult)`; the move is blocked if **either** endpoint's condition has `blocks_travel`.
- `combat_modifier` / `loot_modifier` / `discovery_modifier` are **stored only** — never referenced by this slice's logic. combat→Phase 4, loot→Phase 3, discovery→Phase 2B Map (how easy a location is to discover/map).
- SQLite is the source of truth; timers are reconstructed on startup. The build excludes `*.test.ts` from `tsc`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                         (modify) new weather tables + locations.biome migration
    repositories/
      weatherConditions.ts            (new) condition catalog
      biomes.ts                       (new) biomes + biome_conditions + weather_transitions
      locationWeather.ts              (new) per-location current weather state
      planetClimates.ts               (new) per-planet default biome
      locations.ts                    (modify) setLocationBiome, listActiveLocationsWithBiome
  world/
    weather.ts                        (new) initialCondition/nextCondition (pure) + tickWeather/initWeather (deps)
    weatherEffects.ts                 (new) conditionFor/worstMultiplier/eitherBlocks/locationBlocks (pure)
    graph.ts                          (modify) weather-aware getReachable + computeDuration
  discord/
    weatherDisplay.ts                 (new) pinned embed + transient announcement (thin)
    weatherDeps.ts                    (new) buildWeatherDeps(client, db): WeatherDeps
  commands/
    weather.ts                        (new) /weather
    gm.ts                             (modify) biome/condition/climate/terraform/weather subcommands + seed-defaults
  events/
    ready.ts                          (modify) initWeather + start interval
    channelCreate.ts                  (modify) apply planet default biome on auto-register
  types.ts                            (modify) weather row types + WeatherDeps + LocationRow.biome
README.md                            (modify) Weather section
```

---

### Task 1: Schema — weather tables and locations.biome migration

**Files:**
- Modify: `src/db/schema.ts`
- Test: `src/db/weatherSchema.test.ts`

**Interfaces:**
- Consumes: `applySchema(db)` (existing).
- Produces: schema with tables `weather_conditions`, `biomes`, `biome_conditions`, `weather_transitions`, `planet_climates`, `location_weather`, and a `biome` column on `locations`.

- [ ] **Step 1: Write the failing test** in `src/db/weatherSchema.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';

function cols(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name);
}

describe('weather schema', () => {
  it('creates weather tables and adds locations.biome', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: { name: string }) => r.name);
    for (const t of ['weather_conditions', 'biomes', 'biome_conditions', 'weather_transitions', 'planet_climates', 'location_weather']) {
      expect(tables).toContain(t);
    }
    expect(cols(db, 'locations')).toContain('biome');
  });

  it('is idempotent (biome column not added twice)', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(() => applySchema(db)).not.toThrow();
    expect(cols(db, 'locations').filter((c) => c === 'biome')).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/weatherSchema.test.ts`
Expected: FAIL — `weather_conditions` table missing / `biome` column missing.

- [ ] **Step 3: Implement** — append the weather DDL and the column migration in `src/db/schema.ts`

In `src/db/schema.ts`, add the new tables to the `SCHEMA` string (append before the closing backtick):
```sql
CREATE TABLE IF NOT EXISTS weather_conditions (
  name TEXT PRIMARY KEY,
  emoji TEXT NOT NULL DEFAULT '',
  travel_multiplier REAL NOT NULL DEFAULT 1.0,
  blocks_travel INTEGER NOT NULL DEFAULT 0,
  combat_modifier REAL NOT NULL DEFAULT 1.0,
  loot_modifier REAL NOT NULL DEFAULT 1.0,
  discovery_modifier REAL NOT NULL DEFAULT 1.0,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS biomes (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS biome_conditions (
  biome TEXT NOT NULL,
  condition TEXT NOT NULL,
  base_weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (biome, condition)
);
CREATE TABLE IF NOT EXISTS weather_transitions (
  biome TEXT NOT NULL,
  from_condition TEXT NOT NULL,
  to_condition TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (biome, from_condition, to_condition)
);
CREATE TABLE IF NOT EXISTS planet_climates (
  planet TEXT PRIMARY KEY,
  default_biome TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS location_weather (
  location_id TEXT PRIMARY KEY,
  condition TEXT NOT NULL,
  since INTEGER NOT NULL,
  pinned_message_id TEXT
);
```

Then change `applySchema` to also run the additive column migration:
```ts
export function applySchema(db: Db): void {
  db.exec(SCHEMA);
  // Additive migration: add locations.biome if an older DB predates it.
  const hasBiome = (db.prepare('PRAGMA table_info(locations)').all() as { name: string }[])
    .some((c) => c.name === 'biome');
  if (!hasBiome) db.exec('ALTER TABLE locations ADD COLUMN biome TEXT');
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/weatherSchema.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/db/weatherSchema.test.ts
git commit -m "feat: add weather schema and locations.biome migration"
```

---

### Task 2: Weather conditions repository

**Files:**
- Create: `src/db/repositories/weatherConditions.ts`
- Test: `src/db/repositories/weatherConditions.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `WeatherConditionRow { name, emoji, travel_multiplier, blocks_travel: 0|1, combat_modifier, loot_modifier, discovery_modifier, description }`; `upsertCondition(db, row)`, `getCondition(db, name): WeatherConditionRow | undefined`, `listConditions(db): WeatherConditionRow[]`, `removeCondition(db, name)`.

- [ ] **Step 1: Add `WeatherConditionRow` to `src/types.ts`** (keep imports at top)

```ts
export interface WeatherConditionRow {
  name: string;
  emoji: string;
  travel_multiplier: number;
  blocks_travel: 0 | 1;
  combat_modifier: number;
  loot_modifier: number;
  discovery_modifier: number;
  description: string;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/weatherConditions.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getCondition, listConditions, removeCondition, upsertCondition } from './weatherConditions.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const storm = {
  name: 'storm', emoji: '⛈', travel_multiplier: 2.0, blocks_travel: 0 as const,
  combat_modifier: 1.5, loot_modifier: 0.8, discovery_modifier: 0.7, description: 'A violent storm.',
};

describe('weatherConditions repo', () => {
  it('upserts and reads a condition', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    expect(getCondition(db, 'storm')).toMatchObject({ travel_multiplier: 2.0, emoji: '⛈' });
  });
  it('upsert overwrites existing fields', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    upsertCondition(db, { ...storm, travel_multiplier: 3.0, blocks_travel: 1 });
    expect(getCondition(db, 'storm')).toMatchObject({ travel_multiplier: 3.0, blocks_travel: 1 });
    expect(listConditions(db)).toHaveLength(1);
  });
  it('removes a condition', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    removeCondition(db, 'storm');
    expect(getCondition(db, 'storm')).toBeUndefined();
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/weatherConditions.test.ts`
Expected: FAIL — cannot find module `./weatherConditions.js`.

- [ ] **Step 4: Implement `src/db/repositories/weatherConditions.ts`**

```ts
import type { Db, WeatherConditionRow } from '../../types.js';

export function upsertCondition(db: Db, row: WeatherConditionRow): void {
  db.prepare(
    `INSERT INTO weather_conditions
       (name, emoji, travel_multiplier, blocks_travel, combat_modifier, loot_modifier, discovery_modifier, description)
     VALUES (@name, @emoji, @travel_multiplier, @blocks_travel, @combat_modifier, @loot_modifier, @discovery_modifier, @description)
     ON CONFLICT(name) DO UPDATE SET
       emoji = excluded.emoji,
       travel_multiplier = excluded.travel_multiplier,
       blocks_travel = excluded.blocks_travel,
       combat_modifier = excluded.combat_modifier,
       loot_modifier = excluded.loot_modifier,
       discovery_modifier = excluded.discovery_modifier,
       description = excluded.description`,
  ).run(row);
}

export function getCondition(db: Db, name: string): WeatherConditionRow | undefined {
  return db.prepare('SELECT * FROM weather_conditions WHERE name = ?').get(name) as
    | WeatherConditionRow
    | undefined;
}

export function listConditions(db: Db): WeatherConditionRow[] {
  return db.prepare('SELECT * FROM weather_conditions ORDER BY name').all() as WeatherConditionRow[];
}

export function removeCondition(db: Db, name: string): void {
  db.prepare('DELETE FROM weather_conditions WHERE name = ?').run(name);
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/weatherConditions.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/weatherConditions.ts src/db/repositories/weatherConditions.test.ts src/types.ts
git commit -m "feat: add weather conditions repository"
```

---

### Task 3: Biomes repository (biomes, biome conditions, transitions)

**Files:**
- Create: `src/db/repositories/biomes.ts`
- Test: `src/db/repositories/biomes.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `BiomeConditionRow { biome, condition, base_weight }`, `TransitionRow { biome, from_condition, to_condition, weight }`; `upsertBiome(db, name, description)`, `getBiome(db, name): { name, description } | undefined`, `listBiomes(db)`, `removeBiome(db, name)`, `setBiomeCondition(db, biome, condition, baseWeight)`, `removeBiomeCondition(db, biome, condition)`, `listBiomeConditions(db, biome): BiomeConditionRow[]`, `setTransition(db, biome, from, to, weight)`, `listTransitionsFrom(db, biome, from): TransitionRow[]`.

- [ ] **Step 1: Add types to `src/types.ts`**

```ts
export interface BiomeConditionRow { biome: string; condition: string; base_weight: number; }
export interface TransitionRow { biome: string; from_condition: string; to_condition: string; weight: number; }
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/biomes.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getBiome, listBiomeConditions, listTransitionsFrom, removeBiomeCondition,
  setBiomeCondition, setTransition, upsertBiome,
} from './biomes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('biomes repo', () => {
  it('upserts a biome and lists its conditions with weights', () => {
    const db = freshDb();
    upsertBiome(db, 'desert', 'Hot and dry');
    setBiomeCondition(db, 'desert', 'clear', 5);
    setBiomeCondition(db, 'desert', 'sandstorm', 1);
    setBiomeCondition(db, 'desert', 'clear', 8); // upsert weight
    expect(getBiome(db, 'desert')).toMatchObject({ description: 'Hot and dry' });
    const conds = listBiomeConditions(db, 'desert').sort((a, b) => a.condition.localeCompare(b.condition));
    expect(conds).toEqual([
      { biome: 'desert', condition: 'clear', base_weight: 8 },
      { biome: 'desert', condition: 'sandstorm', base_weight: 1 },
    ]);
  });

  it('removes a biome condition', () => {
    const db = freshDb();
    setBiomeCondition(db, 'desert', 'clear', 5);
    removeBiomeCondition(db, 'desert', 'clear');
    expect(listBiomeConditions(db, 'desert')).toHaveLength(0);
  });

  it('stores transitions and lists them per from-condition', () => {
    const db = freshDb();
    setTransition(db, 'desert', 'clear', 'sandstorm', 2);
    setTransition(db, 'desert', 'clear', 'clear', 5);
    setTransition(db, 'desert', 'sandstorm', 'clear', 3);
    setTransition(db, 'desert', 'clear', 'sandstorm', 9); // upsert weight
    const fromClear = listTransitionsFrom(db, 'desert', 'clear').sort((a, b) => a.to_condition.localeCompare(b.to_condition));
    expect(fromClear).toEqual([
      { biome: 'desert', from_condition: 'clear', to_condition: 'clear', weight: 5 },
      { biome: 'desert', from_condition: 'clear', to_condition: 'sandstorm', weight: 9 },
    ]);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/biomes.test.ts`
Expected: FAIL — cannot find module `./biomes.js`.

- [ ] **Step 4: Implement `src/db/repositories/biomes.ts`**

```ts
import type { BiomeConditionRow, Db, TransitionRow } from '../../types.js';

export function upsertBiome(db: Db, name: string, description = ''): void {
  db.prepare(
    `INSERT INTO biomes (name, description) VALUES (?, ?)
     ON CONFLICT(name) DO UPDATE SET description = excluded.description`,
  ).run(name, description);
}

export function getBiome(db: Db, name: string): { name: string; description: string } | undefined {
  return db.prepare('SELECT * FROM biomes WHERE name = ?').get(name) as
    | { name: string; description: string }
    | undefined;
}

export function listBiomes(db: Db): { name: string; description: string }[] {
  return db.prepare('SELECT * FROM biomes ORDER BY name').all() as { name: string; description: string }[];
}

export function removeBiome(db: Db, name: string): void {
  db.prepare('DELETE FROM biomes WHERE name = ?').run(name);
}

export function setBiomeCondition(db: Db, biome: string, condition: string, baseWeight: number): void {
  db.prepare(
    `INSERT INTO biome_conditions (biome, condition, base_weight) VALUES (?, ?, ?)
     ON CONFLICT(biome, condition) DO UPDATE SET base_weight = excluded.base_weight`,
  ).run(biome, condition, baseWeight);
}

export function removeBiomeCondition(db: Db, biome: string, condition: string): void {
  db.prepare('DELETE FROM biome_conditions WHERE biome = ? AND condition = ?').run(biome, condition);
}

export function listBiomeConditions(db: Db, biome: string): BiomeConditionRow[] {
  return db.prepare('SELECT * FROM biome_conditions WHERE biome = ?').all(biome) as BiomeConditionRow[];
}

export function setTransition(db: Db, biome: string, from: string, to: string, weight: number): void {
  db.prepare(
    `INSERT INTO weather_transitions (biome, from_condition, to_condition, weight) VALUES (?, ?, ?, ?)
     ON CONFLICT(biome, from_condition, to_condition) DO UPDATE SET weight = excluded.weight`,
  ).run(biome, from, to, weight);
}

export function listTransitionsFrom(db: Db, biome: string, from: string): TransitionRow[] {
  return db
    .prepare('SELECT * FROM weather_transitions WHERE biome = ? AND from_condition = ?')
    .all(biome, from) as TransitionRow[];
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/biomes.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/biomes.ts src/db/repositories/biomes.test.ts src/types.ts
git commit -m "feat: add biomes repository"
```

---

### Task 4: Location-weather and planet-climate repositories

**Files:**
- Create: `src/db/repositories/locationWeather.ts`
- Create: `src/db/repositories/planetClimates.ts`
- Test: `src/db/repositories/locationWeather.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `LocationWeatherRow { location_id, condition, since, pinned_message_id: string | null }`; `setLocationWeather(db, locationId, condition, since)` (preserves `pinned_message_id`), `getLocationWeather(db, locationId): LocationWeatherRow | undefined`, `setPinnedMessageId(db, locationId, messageId)`, `listLocationWeather(db): LocationWeatherRow[]`; and `setPlanetClimate(db, planet, biome)`, `getPlanetClimate(db, planet): string | undefined`.

- [ ] **Step 1: Add `LocationWeatherRow` to `src/types.ts`**

```ts
export interface LocationWeatherRow {
  location_id: string;
  condition: string;
  since: number;
  pinned_message_id: string | null;
}
```

- [ ] **Step 2: Write the failing test** in `src/db/repositories/locationWeather.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocationWeather, listLocationWeather, setLocationWeather, setPinnedMessageId,
} from './locationWeather.js';
import { getPlanetClimate, setPlanetClimate } from './planetClimates.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('locationWeather repo', () => {
  it('sets and reads weather, defaulting pinned_message_id to null', () => {
    const db = freshDb();
    setLocationWeather(db, 'loc1', 'clear', 100);
    expect(getLocationWeather(db, 'loc1')).toEqual({
      location_id: 'loc1', condition: 'clear', since: 100, pinned_message_id: null,
    });
  });

  it('setLocationWeather preserves an existing pinned_message_id', () => {
    const db = freshDb();
    setLocationWeather(db, 'loc1', 'clear', 100);
    setPinnedMessageId(db, 'loc1', 'msg9');
    setLocationWeather(db, 'loc1', 'storm', 200);
    expect(getLocationWeather(db, 'loc1')).toMatchObject({ condition: 'storm', since: 200, pinned_message_id: 'msg9' });
  });

  it('lists all location weather rows', () => {
    const db = freshDb();
    setLocationWeather(db, 'a', 'clear', 1);
    setLocationWeather(db, 'b', 'rain', 1);
    expect(listLocationWeather(db)).toHaveLength(2);
  });
});

describe('planetClimates repo', () => {
  it('sets and reads a planet default biome', () => {
    const db = freshDb();
    expect(getPlanetClimate(db, 'abrogate')).toBeUndefined();
    setPlanetClimate(db, 'abrogate', 'desert');
    setPlanetClimate(db, 'abrogate', 'tundra'); // upsert
    expect(getPlanetClimate(db, 'abrogate')).toBe('tundra');
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/locationWeather.test.ts`
Expected: FAIL — cannot find module `./locationWeather.js`.

- [ ] **Step 4: Implement `src/db/repositories/locationWeather.ts`**

```ts
import type { Db, LocationWeatherRow } from '../../types.js';

export function setLocationWeather(db: Db, locationId: string, condition: string, since: number): void {
  db.prepare(
    `INSERT INTO location_weather (location_id, condition, since, pinned_message_id)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(location_id) DO UPDATE SET condition = excluded.condition, since = excluded.since`,
  ).run(locationId, condition, since);
}

export function getLocationWeather(db: Db, locationId: string): LocationWeatherRow | undefined {
  return db.prepare('SELECT * FROM location_weather WHERE location_id = ?').get(locationId) as
    | LocationWeatherRow
    | undefined;
}

export function setPinnedMessageId(db: Db, locationId: string, messageId: string): void {
  db.prepare('UPDATE location_weather SET pinned_message_id = ? WHERE location_id = ?').run(messageId, locationId);
}

export function listLocationWeather(db: Db): LocationWeatherRow[] {
  return db.prepare('SELECT * FROM location_weather').all() as LocationWeatherRow[];
}
```

- [ ] **Step 5: Implement `src/db/repositories/planetClimates.ts`**

```ts
import type { Db } from '../../types.js';

export function setPlanetClimate(db: Db, planet: string, biome: string): void {
  db.prepare(
    `INSERT INTO planet_climates (planet, default_biome) VALUES (?, ?)
     ON CONFLICT(planet) DO UPDATE SET default_biome = excluded.default_biome`,
  ).run(planet, biome);
}

export function getPlanetClimate(db: Db, planet: string): string | undefined {
  const row = db.prepare('SELECT default_biome FROM planet_climates WHERE planet = ?').get(planet) as
    | { default_biome: string }
    | undefined;
  return row?.default_biome;
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/locationWeather.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/repositories/locationWeather.ts src/db/repositories/planetClimates.ts src/db/repositories/locationWeather.test.ts src/types.ts
git commit -m "feat: add location-weather and planet-climate repositories"
```

---

### Task 5: Locations repository — biome support

**Files:**
- Modify: `src/db/repositories/locations.ts`
- Test: `src/db/repositories/locationsBiome.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: existing `upsertLocation`, `getLocation`, `LocationRow`.
- Produces: `LocationRow` gains `biome: string | null`; `setLocationBiome(db, id, biome | null)`, `listActiveLocationsWithBiome(db): LocationRow[]` (state='active' AND biome IS NOT NULL).

- [ ] **Step 1: Add `biome` to `LocationRow` in `src/types.ts`**

Change the `LocationRow` interface to include:
```ts
  biome: string | null;
```
(Add the field after `state`.)

- [ ] **Step 2: Write the failing test** in `src/db/repositories/locationsBiome.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocation, listActiveLocationsWithBiome, retireLocation, setLocationBiome, upsertLocation,
} from './locations.js';

function seed() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  return db;
}

describe('locations biome support', () => {
  it('defaults biome to null and sets it', () => {
    const db = seed();
    expect(getLocation(db, '1')?.biome).toBeNull();
    setLocationBiome(db, '1', 'desert');
    expect(getLocation(db, '1')?.biome).toBe('desert');
    setLocationBiome(db, '1', null);
    expect(getLocation(db, '1')?.biome).toBeNull();
  });

  it('lists only active locations that have a biome', () => {
    const db = seed();
    setLocationBiome(db, '1', 'desert');
    setLocationBiome(db, '2', 'tundra');
    retireLocation(db, '2');
    expect(listActiveLocationsWithBiome(db).map((l) => l.id)).toEqual(['1']);
  });

  it('re-upserting a location preserves its biome', () => {
    const db = seed();
    setLocationBiome(db, '1', 'desert');
    upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 2 });
    expect(getLocation(db, '1')?.biome).toBe('desert');
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/db/repositories/locationsBiome.test.ts`
Expected: FAIL — `setLocationBiome` / `listActiveLocationsWithBiome` not exported.

- [ ] **Step 4: Implement** — add to `src/db/repositories/locations.ts`

Append these functions (do NOT change `upsertLocation` — its `ON CONFLICT` clause must keep leaving `biome` untouched so terraformed biomes survive re-registration):
```ts
export function setLocationBiome(db: Db, id: string, biome: string | null): void {
  db.prepare('UPDATE locations SET biome = ? WHERE id = ?').run(biome, id);
}

export function listActiveLocationsWithBiome(db: Db): LocationRow[] {
  return db
    .prepare("SELECT * FROM locations WHERE state = 'active' AND biome IS NOT NULL")
    .all() as LocationRow[];
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/db/repositories/locationsBiome.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/locations.ts src/db/repositories/locationsBiome.test.ts src/types.ts
git commit -m "feat: add biome support to locations repository"
```

---

### Task 6: Weather transition engine (pure)

**Files:**
- Create: `src/world/weather.ts` (engine only this task; scheduler added in Task 9)
- Test: `src/world/weatherEngine.test.ts`

**Interfaces:**
- Consumes: `listBiomeConditions`, `listTransitionsFrom`.
- Produces: `initialCondition(db, biome, rng): string | null`, `nextCondition(db, biome, current, rng): string | null`. `rng()` returns a value in `[0,1)`.

- [ ] **Step 1: Write the failing test** in `src/world/weatherEngine.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeCondition, setTransition } from '../db/repositories/biomes.js';
import { initialCondition, nextCondition } from './weather.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  setBiomeCondition(db, 'desert', 'clear', 3);   // weights: clear=3, sandstorm=1 (total 4)
  setBiomeCondition(db, 'desert', 'sandstorm', 1);
  return db;
}

describe('initialCondition', () => {
  it('weighted-picks from biome base weights', () => {
    const db = world();
    // rng 0.0 -> first bucket (clear, weight 3 covers [0,0.75)); 0.9 -> sandstorm
    expect(initialCondition(db, 'desert', () => 0.0)).toBe('clear');
    expect(initialCondition(db, 'desert', () => 0.9)).toBe('sandstorm');
  });
  it('returns null for a biome with no conditions', () => {
    const db = world();
    expect(initialCondition(db, 'void', () => 0.5)).toBeNull();
  });
});

describe('nextCondition', () => {
  it('uses transition weights from the current condition when present', () => {
    const db = world();
    setTransition(db, 'desert', 'clear', 'clear', 1);     // [0,0.5)
    setTransition(db, 'desert', 'clear', 'sandstorm', 1); // [0.5,1)
    expect(nextCondition(db, 'desert', 'clear', () => 0.1)).toBe('clear');
    expect(nextCondition(db, 'desert', 'clear', () => 0.6)).toBe('sandstorm');
  });
  it('falls back to base weights when no transitions for the current condition', () => {
    const db = world(); // no transitions defined
    expect(nextCondition(db, 'desert', 'clear', () => 0.0)).toBe('clear');
    expect(nextCondition(db, 'desert', 'clear', () => 0.9)).toBe('sandstorm');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/weatherEngine.test.ts`
Expected: FAIL — cannot find module `./weather.js`.

- [ ] **Step 3: Implement `src/world/weather.ts`**

```ts
import { listBiomeConditions, listTransitionsFrom } from '../db/repositories/biomes.js';
import type { Db } from '../types.js';

/** Weighted pick from [{value, weight}]; rng() in [0,1). Returns null if empty. */
function weightedPick(items: { value: string; weight: number }[], rng: () => number): string | null {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r < 0) return item.value;
  }
  return items[items.length - 1].value; // float safety
}

export function initialCondition(db: Db, biome: string, rng: () => number): string | null {
  const items = listBiomeConditions(db, biome).map((c) => ({ value: c.condition, weight: c.base_weight }));
  return weightedPick(items, rng);
}

export function nextCondition(db: Db, biome: string, current: string, rng: () => number): string | null {
  const transitions = listTransitionsFrom(db, biome, current);
  if (transitions.length > 0) {
    return weightedPick(transitions.map((t) => ({ value: t.to_condition, weight: t.weight })), rng);
  }
  return initialCondition(db, biome, rng);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/weatherEngine.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/weather.ts src/world/weatherEngine.test.ts
git commit -m "feat: add weather transition engine"
```

---

### Task 7: Weather effects (pure)

**Files:**
- Create: `src/world/weatherEffects.ts`
- Test: `src/world/weatherEffects.test.ts`

**Interfaces:**
- Consumes: `getLocationWeather`, `getCondition`.
- Produces: `conditionFor(db, locationId): WeatherConditionRow | null`, `locationBlocks(db, locationId): boolean`, `eitherBlocks(db, fromId, toId): boolean`, `worstMultiplier(db, fromId, toId): number` (max of endpoint `travel_multiplier`, default 1.0).

- [ ] **Step 1: Write the failing test** in `src/world/weatherEffects.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { conditionFor, eitherBlocks, locationBlocks, worstMultiplier } from './weatherEffects.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertCondition(db, { name: 'clear', emoji: '', travel_multiplier: 1.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'storm', emoji: '', travel_multiplier: 2.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1.5, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  setLocationWeather(db, 'clearLoc', 'clear', 1);
  setLocationWeather(db, 'stormLoc', 'storm', 1);
  setLocationWeather(db, 'blizLoc', 'blizzard', 1);
  return db;
}

describe('weatherEffects', () => {
  it('conditionFor returns the condition row or null for no weather', () => {
    const db = world();
    expect(conditionFor(db, 'stormLoc')?.travel_multiplier).toBe(2.0);
    expect(conditionFor(db, 'unknown')).toBeNull();
  });
  it('locationBlocks reflects blocks_travel', () => {
    const db = world();
    expect(locationBlocks(db, 'blizLoc')).toBe(true);
    expect(locationBlocks(db, 'clearLoc')).toBe(false);
    expect(locationBlocks(db, 'noWeather')).toBe(false);
  });
  it('eitherBlocks is true if origin or destination blocks', () => {
    const db = world();
    expect(eitherBlocks(db, 'clearLoc', 'blizLoc')).toBe(true);
    expect(eitherBlocks(db, 'blizLoc', 'clearLoc')).toBe(true);
    expect(eitherBlocks(db, 'clearLoc', 'stormLoc')).toBe(false);
  });
  it('worstMultiplier takes the max of the two endpoints, default 1.0', () => {
    const db = world();
    expect(worstMultiplier(db, 'clearLoc', 'stormLoc')).toBe(2.0);
    expect(worstMultiplier(db, 'stormLoc', 'clearLoc')).toBe(2.0);
    expect(worstMultiplier(db, 'clearLoc', 'noWeather')).toBe(1.0);
    expect(worstMultiplier(db, 'noWeatherA', 'noWeatherB')).toBe(1.0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/weatherEffects.test.ts`
Expected: FAIL — cannot find module `./weatherEffects.js`.

- [ ] **Step 3: Implement `src/world/weatherEffects.ts`**

```ts
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import { getCondition } from '../db/repositories/weatherConditions.js';
import type { Db, WeatherConditionRow } from '../types.js';

export function conditionFor(db: Db, locationId: string): WeatherConditionRow | null {
  const weather = getLocationWeather(db, locationId);
  if (!weather) return null;
  return getCondition(db, weather.condition) ?? null;
}

export function locationBlocks(db: Db, locationId: string): boolean {
  return conditionFor(db, locationId)?.blocks_travel === 1;
}

export function eitherBlocks(db: Db, fromId: string, toId: string): boolean {
  return locationBlocks(db, fromId) || locationBlocks(db, toId);
}

export function worstMultiplier(db: Db, fromId: string, toId: string): number {
  const from = conditionFor(db, fromId)?.travel_multiplier ?? 1.0;
  const to = conditionFor(db, toId)?.travel_multiplier ?? 1.0;
  return Math.max(from, to);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/weatherEffects.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/weatherEffects.ts src/world/weatherEffects.test.ts
git commit -m "feat: add weather effects helpers"
```

---

### Task 8: Weather-aware graph (getReachable + computeDuration)

**Files:**
- Modify: `src/world/graph.ts`
- Test: `src/world/graphWeather.test.ts`

**Interfaces:**
- Consumes: `eitherBlocks`, `locationBlocks`, `worstMultiplier` (Task 7).
- Produces: modified `getReachable` (origin-blocked → `[]`; excludes destinations that block) and `computeDuration` (× worst-of multiplier, rounded).

- [ ] **Step 1: Write the failing test** in `src/world/graphWeather.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { computeDuration, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  upsertCondition(db, { name: 'clear', emoji: '', travel_multiplier: 1.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'storm', emoji: '', travel_multiplier: 2.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1.0, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  return db;
}

describe('weather-aware getReachable', () => {
  it('excludes destinations whose weather blocks travel', () => {
    const db = world();
    setLocationWeather(db, '2', 'blizzard', 1);
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['3']);
  });
  it('returns nothing when the origin is weathered-in', () => {
    const db = world();
    setLocationWeather(db, '1', 'blizzard', 1);
    expect(getReachable(db, '1')).toEqual([]);
  });
  it('is unaffected by non-blocking weather', () => {
    const db = world();
    setLocationWeather(db, '2', 'storm', 1);
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });
});

describe('weather-aware computeDuration', () => {
  it('multiplies by the worst-of-endpoints multiplier', () => {
    const db = world();
    setLocationWeather(db, '2', 'storm', 1); // dest 2x
    expect(computeDuration(db, '1', '2', 'walk')).toBe(120); // walk default 60 * 2
  });
  it('is unchanged with no weather', () => {
    const db = world();
    expect(computeDuration(db, '1', '2', 'walk')).toBe(60);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/graphWeather.test.ts`
Expected: FAIL — blocked destinations still returned / duration not multiplied.

- [ ] **Step 3: Modify `src/world/graph.ts`**

Add the import at the top:
```ts
import { eitherBlocks, locationBlocks, worstMultiplier } from './weatherEffects.js';
```

In `getReachable`, after the existing early-return for an inactive/unknown origin, add an origin-blocked guard, and filter blocked destinations from the final result. Specifically:
- Right after `if (!from || from.state !== 'active') return [];` add:
  ```ts
  if (locationBlocks(db, fromId)) return [];
  ```
- Change the final `return [...reachable.values()];` to:
  ```ts
  return [...reachable.values()].filter((loc) => !locationBlocks(db, loc.id));
  ```

In `computeDuration`, change the final return so the base seconds are scaled by the worst-of multiplier and rounded:
```ts
export function computeDuration(db: Db, fromId: string, toId: string, method: TravelMethod): number {
  const route = getRoute(db, fromId, toId);
  const base = route?.duration_override != null ? route.duration_override : getTravelDurations(db)[method];
  return Math.round(base * worstMultiplier(db, fromId, toId));
}
```
(Keep the existing imports; `eitherBlocks` is imported for symmetry/use by callers but if it is not referenced in graph.ts, import only `locationBlocks` and `worstMultiplier` to avoid an unused import. Use exactly the symbols you reference.)

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/graphWeather.test.ts src/world/graph.test.ts`
Expected: PASS (new 5 + existing graph tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/graph.ts src/world/graphWeather.test.ts
git commit -m "feat: make world graph weather-aware (block + slow travel)"
```

---

### Task 9: Weather scheduler (tickWeather + initWeather)

**Files:**
- Modify: `src/world/weather.ts` (add scheduler functions)
- Test: `src/world/weatherScheduler.test.ts`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `listActiveLocationsWithBiome`, `getLocationWeather`, `setLocationWeather`, `initialCondition`, `nextCondition`.
- Produces: in `src/types.ts`, `WeatherDeps`:
  ```ts
  export interface WeatherDeps {
    db: Db;
    now(): number;
    rng(): number;
    onChange(locationId: string, prev: string | null, next: string): Promise<void>;
  }
  ```
  and `initWeather(deps): Promise<void>`, `tickWeather(deps): Promise<void>`.

- [ ] **Step 1: Add `WeatherDeps` to `src/types.ts`** (exact block above; keep imports at top).

- [ ] **Step 2: Write the failing test** in `src/world/weatherScheduler.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeCondition, setTransition } from '../db/repositories/biomes.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import type { WeatherDeps } from '../types.js';
import { initWeather, tickWeather } from './weather.js';

function makeDeps(rngValue = 0.0): WeatherDeps & { changes: [string, string | null, string][] } {
  const db = new Database(':memory:');
  applySchema(db);
  setBiomeCondition(db, 'desert', 'clear', 1);
  setBiomeCondition(db, 'desert', 'sandstorm', 0); // weight 0 so rng 0 always picks 'clear'
  setTransition(db, 'desert', 'clear', 'sandstorm', 1); // from clear -> always sandstorm
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  setLocationBiome(db, '1', 'desert');
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 }); // no biome
  const changes: [string, string | null, string][] = [];
  return {
    db, changes,
    now: () => 1000,
    rng: () => rngValue,
    onChange: vi.fn(async (id, prev, next) => void changes.push([id, prev, next])),
  };
}

describe('initWeather', () => {
  it('seeds initial weather for biome locations and fires onChange(prev=null)', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);
    expect(getLocationWeather(deps.db, '1')).toMatchObject({ condition: 'clear', since: 1000 });
    expect(getLocationWeather(deps.db, '2')).toBeUndefined(); // no biome
    expect(deps.changes).toEqual([['1', null, 'clear']]);
  });
  it('does not reseed a location that already has weather', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);
    deps.changes.length = 0;
    await initWeather(deps);
    expect(deps.changes).toEqual([]);
  });
});

describe('tickWeather', () => {
  it('advances each biome location via nextCondition and fires onChange(prev,next)', async () => {
    const deps = makeDeps(0.0);
    await initWeather(deps);            // -> '1' clear
    deps.changes.length = 0;
    await tickWeather(deps);            // clear -> sandstorm (only transition)
    expect(getLocationWeather(deps.db, '1')).toMatchObject({ condition: 'sandstorm', since: 1000 });
    expect(deps.changes).toEqual([['1', 'clear', 'sandstorm']]);
  });
  it('isolates a failing onChange so other locations still advance', async () => {
    const deps = makeDeps(0.0);
    upsertLocation(deps.db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
    setLocationBiome(deps.db, '3', 'desert');
    await initWeather(deps);
    deps.changes.length = 0;
    let calls = 0;
    deps.onChange = vi.fn(async (id) => { calls++; if (id === '1') throw new Error('boom'); });
    await tickWeather(deps);
    // both locations advanced in the DB despite one onChange throwing
    expect(getLocationWeather(deps.db, '1')?.condition).toBe('sandstorm');
    expect(getLocationWeather(deps.db, '3')?.condition).toBe('sandstorm');
    expect(calls).toBe(2);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/weatherScheduler.test.ts`
Expected: FAIL — `initWeather` / `tickWeather` not exported.

- [ ] **Step 4: Append to `src/world/weather.ts`**

Add imports at the top of the file (alongside the existing biome imports):
```ts
import { listActiveLocationsWithBiome } from '../db/repositories/locations.js';
import { getLocationWeather, setLocationWeather } from '../db/repositories/locationWeather.js';
import type { Db, WeatherDeps } from '../types.js';
```
(Adjust the existing `import type { Db }` line so `Db` isn't imported twice — import `Db` and `WeatherDeps` together from `../types.js`.)

Append the scheduler functions:
```ts
/** On startup: seed weather for biome locations that have none, then notify. */
export async function initWeather(deps: WeatherDeps): Promise<void> {
  for (const loc of listActiveLocationsWithBiome(deps.db)) {
    if (getLocationWeather(deps.db, loc.id)) continue;
    const condition = initialCondition(deps.db, loc.biome as string, deps.rng);
    if (!condition) continue;
    setLocationWeather(deps.db, loc.id, condition, deps.now());
    try {
      await deps.onChange(loc.id, null, condition);
    } catch (error) {
      console.error(`weather initWeather onChange failed for ${loc.id}:`, error);
    }
  }
}

/** One interval step: advance every biome location's weather. */
export async function tickWeather(deps: WeatherDeps): Promise<void> {
  for (const loc of listActiveLocationsWithBiome(deps.db)) {
    const current = getLocationWeather(deps.db, loc.id);
    const prev = current?.condition ?? null;
    const next = prev
      ? nextCondition(deps.db, loc.biome as string, prev, deps.rng)
      : initialCondition(deps.db, loc.biome as string, deps.rng);
    if (!next) continue;
    setLocationWeather(deps.db, loc.id, next, deps.now());
    try {
      await deps.onChange(loc.id, prev, next);
    } catch (error) {
      console.error(`weather tickWeather onChange failed for ${loc.id}:`, error);
    }
  }
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/weatherScheduler.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/world/weather.ts src/world/weatherScheduler.test.ts src/types.ts
git commit -m "feat: add weather scheduler (init + tick)"
```

---

### Task 10: Weather display adapter + deps builder

**Files:**
- Create: `src/discord/weatherDisplay.ts`
- Create: `src/discord/weatherDeps.ts`
- Test: `src/discord/weatherDeps.test.ts`

**Interfaces:**
- Consumes: `WeatherDeps`, `getCondition`, `getLocationWeather`/`setPinnedMessageId`, `listActivePlayersAt`, `getConfig`.
- Produces: `buildWeatherDeps(client, db): WeatherDeps` whose `onChange` updates the pinned embed always and announces only on a real change (`prev != null && prev != next`); a module-level announcement-deletion timer registry. `weatherDisplay.ts` exports `updatePinned(client, db, locationId, conditionName)` and `announceChange(client, db, locationId, conditionName)`.

- [ ] **Step 1: Write the failing test** in `src/discord/weatherDeps.test.ts`

The pure parts (when to announce) are what we test; Discord calls use a fake client.

```ts
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { buildWeatherDeps } from './weatherDeps.js';

function fakeClient() {
  // channels.fetch returns null -> updatePinned/announceChange no-op safely
  return { channels: { fetch: vi.fn(async () => null) } } as never;
}

describe('buildWeatherDeps.onChange', () => {
  it('does not throw when the channel is missing (no-op)', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertCondition(db, { name: 'clear', emoji: '☀', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    const deps = buildWeatherDeps(fakeClient(), db);
    await expect(deps.onChange('loc1', null, 'clear')).resolves.toBeUndefined();
    await expect(deps.onChange('loc1', 'clear', 'storm')).resolves.toBeUndefined();
  });
  it('exposes now and rng', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const deps = buildWeatherDeps(fakeClient(), db);
    expect(typeof deps.now()).toBe('number');
    expect(deps.rng()).toBeGreaterThanOrEqual(0);
    expect(deps.rng()).toBeLessThan(1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/discord/weatherDeps.test.ts`
Expected: FAIL — cannot find module `./weatherDeps.js`.

- [ ] **Step 3: Implement `src/discord/weatherDisplay.ts`**

```ts
import { type Client, EmbedBuilder, type GuildChannel } from 'discord.js';
import { getConfig } from '../db/repositories/config.js';
import { getLocationWeather, setPinnedMessageId } from '../db/repositories/locationWeather.js';
import { listActivePlayersAt } from '../db/repositories/players.js';
import { getCondition } from '../db/repositories/weatherConditions.js';
import type { Db } from '../types.js';

const DEFAULT_TTL_SECONDS = 600;
const deletionTimers = new Map<string, NodeJS.Timeout>();

function sendable(channel: unknown): GuildChannel | null {
  const c = channel as GuildChannel | null;
  return c && 'isSendable' in c && (c as unknown as { isSendable(): boolean }).isSendable() ? c : null;
}

function buildEmbed(db: Db, locationId: string, conditionName: string): EmbedBuilder {
  const cond = getCondition(db, conditionName);
  const emoji = cond?.emoji ? `${cond.emoji} ` : '';
  const mult = cond?.travel_multiplier ?? 1;
  const effect = cond?.blocks_travel ? 'Travel blocked' : mult !== 1 ? `Travel ×${mult}` : 'Travel normal';
  return new EmbedBuilder()
    .setTitle(`${emoji}${conditionName}`)
    .setDescription(cond?.description || 'Current conditions.')
    .addFields({ name: 'Effect', value: effect, inline: true })
    .setColor(0x6699cc);
}

/** Create or edit the location's pinned weather embed. */
export async function updatePinned(client: Client, db: Db, locationId: string, conditionName: string): Promise<void> {
  const channel = sendable(await client.channels.fetch(locationId).catch(() => null));
  if (!channel) return;
  const embed = buildEmbed(db, locationId, conditionName);
  const weather = getLocationWeather(db, locationId);
  const existingId = weather?.pinned_message_id ?? null;
  const sendableChannel = channel as unknown as {
    messages: { fetch(id: string): Promise<{ edit(o: unknown): Promise<unknown> }> };
    send(o: unknown): Promise<{ id: string; pin(): Promise<unknown> }>;
  };
  if (existingId) {
    const msg = await sendableChannel.messages.fetch(existingId).catch(() => null);
    if (msg) {
      await msg.edit({ embeds: [embed] }).catch(() => {});
      return;
    }
  }
  const sent = await sendableChannel.send({ embeds: [embed] }).catch(() => null);
  if (sent) {
    await sent.pin().catch(() => {});
    setPinnedMessageId(db, locationId, sent.id);
  }
}

/** Post a transient announcement if players are present, auto-deleting after TTL. */
export async function announceChange(client: Client, db: Db, locationId: string, conditionName: string): Promise<void> {
  if (listActivePlayersAt(db, locationId).length === 0) return;
  const channel = sendable(await client.channels.fetch(locationId).catch(() => null));
  if (!channel) return;
  const cond = getCondition(db, conditionName);
  const emoji = cond?.emoji ? ` ${cond.emoji}` : '';
  const ttl = Number(getConfig(db, 'weather_announcement_ttl_seconds') ?? DEFAULT_TTL_SECONDS);
  const sent = await (channel as unknown as { send(o: unknown): Promise<{ id: string; delete(): Promise<unknown> }> })
    .send(`The weather shifts to **${conditionName}**${emoji}.`).catch(() => null);
  if (!sent) return;
  const prior = deletionTimers.get(locationId);
  if (prior) clearTimeout(prior);
  deletionTimers.set(locationId, setTimeout(() => {
    deletionTimers.delete(locationId);
    void sent.delete().catch(() => {});
  }, ttl * 1000));
}
```

- [ ] **Step 4: Implement `src/discord/weatherDeps.ts`**

```ts
import type { Client } from 'discord.js';
import type { Db, WeatherDeps } from '../types.js';
import { announceChange, updatePinned } from './weatherDisplay.js';

export function buildWeatherDeps(client: Client, db: Db): WeatherDeps {
  return {
    db,
    now: () => Date.now(),
    rng: () => Math.random(),
    async onChange(locationId, prev, next) {
      await updatePinned(client, db, locationId, next);
      if (prev !== null && prev !== next) {
        await announceChange(client, db, locationId, next);
      }
    },
  };
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/discord/weatherDeps.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add src/discord/weatherDisplay.ts src/discord/weatherDeps.ts src/discord/weatherDeps.test.ts
git commit -m "feat: add weather display adapter and deps builder"
```

---

### Task 11: /weather command

**Files:**
- Create: `src/commands/weather.ts`
- Test: `src/commands/weather.test.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `conditionFor`, `getLocation`.
- Produces: a pure helper `weatherSummary(db, userId): { ok: boolean; message: string }` (the command calls it and replies ephemerally). Default export `Command`.

- [ ] **Step 1: Write the failing test** in `src/commands/weather.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { weatherSummary } from './weather.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  setLocationBiome(db, 'loc1', 'desert');
  upsertCondition(db, { name: 'storm', emoji: '⛈', travel_multiplier: 2, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 0.7, description: 'Lightning everywhere.' });
  setLocationWeather(db, 'loc1', 'storm', 1);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
  return db;
}

describe('weatherSummary', () => {
  it('reports the current location condition and effect', () => {
    const db = world();
    const res = weatherSummary(db, 'u1');
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/storm/i);
    expect(res.message).toMatch(/2/); // multiplier mentioned
  });
  it('handles a player with no character', () => {
    const db = world();
    const res = weatherSummary(db, 'nobody');
    expect(res.ok).toBe(false);
  });
  it('reports clear/no-weather locations gracefully', () => {
    const db = world();
    upsertLocation(db, { id: 'loc2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'loc2', now: 1 });
    const res = weatherSummary(db, 'u2');
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/no weather|clear|calm/i);
  });
}
);
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/weather.test.ts`
Expected: FAIL — cannot find module `./weather.js`.

- [ ] **Step 3: Implement `src/commands/weather.ts`**

```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { conditionFor } from '../world/weatherEffects.js';
import type { Command, Db } from '../types.js';

export function weatherSummary(db: Db, userId: string): { ok: boolean; message: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, message: 'You need a character at a location to check the weather.' };
  }
  const cond = conditionFor(db, player.current_location_id);
  if (!cond) {
    return { ok: true, message: 'The air here is calm — no weather to speak of.' };
  }
  const emoji = cond.emoji ? `${cond.emoji} ` : '';
  const effect = cond.blocks_travel
    ? 'Travel is blocked.'
    : cond.travel_multiplier !== 1
      ? `Travel takes ×${cond.travel_multiplier} as long.`
      : 'Travel is unaffected.';
  return { ok: true, message: `${emoji}**${cond.name}** — ${cond.description || 'Current conditions.'}\n${effect}` };
}

const weather: Command = {
  data: new SlashCommandBuilder().setName('weather').setDescription('Check the weather where you are.'),
  async execute(interaction) {
    const result = weatherSummary(getDb(), interaction.user.id);
    await interaction.reply({ content: result.message, ephemeral: true });
  },
};

export default weather;
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/commands/weather.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/commands/weather.ts src/commands/weather.test.ts
git commit -m "feat: add /weather command"
```

---

### Task 12: /gm weather, biome, condition, climate, terraform subcommands

**Files:**
- Modify: `src/commands/gm.ts`
- Test: `src/commands/gmWeather.test.ts`

**Interfaces:**
- Consumes: all weather/biome/climate/locationWeather repos, `initialCondition` (re-seed on terraform), `setLocationBiome`, `listActiveLocationsByPlanet`.
- Produces: a pure helper `seedDefaultWeather(db)` (idempotent: creates a small biome/condition/transition catalog) used by `/gm weather seed-defaults`; new subcommand groups `biome`, `condition`, `climate`, `weather` wired into the existing `/gm` handler.

- [ ] **Step 1: Write the failing test** in `src/commands/gmWeather.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listBiomeConditions } from '../db/repositories/biomes.js';
import { listConditions } from '../db/repositories/weatherConditions.js';
import { seedDefaultWeather } from './gm.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('seedDefaultWeather', () => {
  it('creates a starter catalog (conditions + at least one biome with conditions)', () => {
    const db = freshDb();
    seedDefaultWeather(db);
    expect(listConditions(db).length).toBeGreaterThanOrEqual(3);
    expect(listBiomeConditions(db, 'temperate').length).toBeGreaterThanOrEqual(2);
  });
  it('is idempotent', () => {
    const db = freshDb();
    seedDefaultWeather(db);
    const before = listConditions(db).length;
    seedDefaultWeather(db);
    expect(listConditions(db).length).toBe(before);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/gmWeather.test.ts`
Expected: FAIL — `seedDefaultWeather` not exported.

- [ ] **Step 3: Implement** — add `seedDefaultWeather` and the new subcommands to `src/commands/gm.ts`

Add imports at the top (only those you use):
```ts
import {
  listBiomes, removeBiome, setBiomeCondition, setTransition, upsertBiome,
} from '../db/repositories/biomes.js';
import { removeCondition, upsertCondition } from '../db/repositories/weatherConditions.js';
import { setPlanetClimate } from '../db/repositories/planetClimates.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { setLocationBiome, listActiveLocationsByPlanet } from '../db/repositories/locations.js';
import { initialCondition } from '../world/weather.js';
```

Add the exported seed helper:
```ts
export function seedDefaultWeather(db: Db): void {
  const conditions = [
    { name: 'clear', emoji: '☀️', travel_multiplier: 1.0, blocks_travel: 0 as const, combat_modifier: 1.0, loot_modifier: 1.0, discovery_modifier: 1.0, description: 'Clear skies.' },
    { name: 'rain', emoji: '🌧️', travel_multiplier: 1.3, blocks_travel: 0 as const, combat_modifier: 1.0, loot_modifier: 1.0, discovery_modifier: 0.9, description: 'Steady rain.' },
    { name: 'storm', emoji: '⛈️', travel_multiplier: 2.0, blocks_travel: 0 as const, combat_modifier: 1.2, loot_modifier: 0.9, discovery_modifier: 0.6, description: 'A dangerous storm.' },
    { name: 'blizzard', emoji: '❄️', travel_multiplier: 1.0, blocks_travel: 1 as const, combat_modifier: 1.3, loot_modifier: 0.8, discovery_modifier: 0.4, description: 'Whiteout — no travel.' },
  ];
  for (const c of conditions) upsertCondition(db, c);
  upsertBiome(db, 'temperate', 'Mild and variable.');
  setBiomeCondition(db, 'temperate', 'clear', 5);
  setBiomeCondition(db, 'temperate', 'rain', 3);
  setBiomeCondition(db, 'temperate', 'storm', 1);
  setTransition(db, 'temperate', 'clear', 'clear', 4);
  setTransition(db, 'temperate', 'clear', 'rain', 2);
  setTransition(db, 'temperate', 'rain', 'storm', 2);
  setTransition(db, 'temperate', 'rain', 'clear', 2);
  setTransition(db, 'temperate', 'storm', 'rain', 3);
  upsertBiome(db, 'arctic', 'Frozen and harsh.');
  setBiomeCondition(db, 'arctic', 'clear', 3);
  setBiomeCondition(db, 'arctic', 'blizzard', 2);
  setTransition(db, 'arctic', 'clear', 'blizzard', 2);
  setTransition(db, 'arctic', 'blizzard', 'clear', 1);
}
```

Extend the `/gm` SlashCommandBuilder with new groups (add these `.addSubcommandGroup(...)` calls in the chain):
```ts
    .addSubcommandGroup((g) =>
      g.setName('condition').setDescription('Weather condition catalog')
        .addSubcommand((s) => s.setName('add').setDescription('Add/update a condition')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))
          .addStringOption((o) => o.setName('emoji').setDescription('Emoji'))
          .addNumberOption((o) => o.setName('travel-multiplier').setDescription('Travel time multiplier (default 1)'))
          .addBooleanOption((o) => o.setName('blocks-travel').setDescription('Blocks travel?'))
          .addNumberOption((o) => o.setName('combat-modifier').setDescription('Combat modifier (stored)'))
          .addNumberOption((o) => o.setName('loot-modifier').setDescription('Loot modifier (stored)'))
          .addNumberOption((o) => o.setName('discovery-modifier').setDescription('Discovery/map modifier (stored)'))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a condition')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('biome').setDescription('Biome catalog')
        .addSubcommand((s) => s.setName('add').setDescription('Add/update a biome')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a biome')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true)))
        .addSubcommand((s) => s.setName('condition').setDescription('Set a biome condition weight')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('condition').setDescription('Condition').setRequired(true))
          .addIntegerOption((o) => o.setName('weight').setDescription('Base weight').setRequired(true)))
        .addSubcommand((s) => s.setName('transition').setDescription('Set a transition weight')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('from').setDescription('From condition').setRequired(true))
          .addStringOption((o) => o.setName('to').setDescription('To condition').setRequired(true))
          .addIntegerOption((o) => o.setName('weight').setDescription('Weight').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('weather').setDescription('Weather control')
        .addSubcommand((s) => s.setName('terraform').setDescription("Change a location's biome")
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('terraform-planet').setDescription("Change a planet's locations' biome")
          .addStringOption((o) => o.setName('planet').setDescription('Planet').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('set').setDescription('Force a location condition now')
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('condition').setDescription('Condition').setRequired(true)))
        .addSubcommand((s) => s.setName('climate').setDescription('Set a planet default biome')
          .addStringOption((o) => o.setName('planet').setDescription('Planet').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('seed-defaults').setDescription('Seed a starter weather catalog')))
```

In the dispatch handler (after the existing groups, before the top-level `sub === 'restore'` checks), add branches. Use `Date.now()` for `since`/re-seed timestamps:
```ts
    } else if (group === 'condition') {
      if (sub === 'add') {
        upsertCondition(db, {
          name: interaction.options.getString('name', true),
          emoji: interaction.options.getString('emoji') ?? '',
          travel_multiplier: interaction.options.getNumber('travel-multiplier') ?? 1.0,
          blocks_travel: interaction.options.getBoolean('blocks-travel') ? 1 : 0,
          combat_modifier: interaction.options.getNumber('combat-modifier') ?? 1.0,
          loot_modifier: interaction.options.getNumber('loot-modifier') ?? 1.0,
          discovery_modifier: interaction.options.getNumber('discovery-modifier') ?? 1.0,
          description: interaction.options.getString('description') ?? '',
        });
      } else {
        removeCondition(db, interaction.options.getString('name', true));
      }
    } else if (group === 'biome') {
      if (sub === 'add') upsertBiome(db, interaction.options.getString('name', true), interaction.options.getString('description') ?? '');
      else if (sub === 'remove') removeBiome(db, interaction.options.getString('name', true));
      else if (sub === 'condition') setBiomeCondition(db, interaction.options.getString('biome', true), interaction.options.getString('condition', true), interaction.options.getInteger('weight', true));
      else setTransition(db, interaction.options.getString('biome', true), interaction.options.getString('from', true), interaction.options.getString('to', true), interaction.options.getInteger('weight', true));
    } else if (group === 'weather') {
      if (sub === 'terraform') {
        const id = interaction.options.getChannel('location', true).id;
        const biome = interaction.options.getString('biome', true);
        setLocationBiome(db, id, biome);
        const cond = initialCondition(db, biome, Math.random);
        if (cond) setLocationWeather(db, id, cond, Date.now());
      } else if (sub === 'terraform-planet') {
        const planet = interaction.options.getString('planet', true);
        const biome = interaction.options.getString('biome', true);
        for (const loc of listActiveLocationsByPlanet(db, planet)) {
          setLocationBiome(db, loc.id, biome);
          const cond = initialCondition(db, biome, Math.random);
          if (cond) setLocationWeather(db, loc.id, cond, Date.now());
        }
      } else if (sub === 'set') {
        setLocationWeather(db, interaction.options.getChannel('location', true).id, interaction.options.getString('condition', true), Date.now());
      } else if (sub === 'climate') {
        setPlanetClimate(db, interaction.options.getString('planet', true), interaction.options.getString('biome', true));
      } else {
        seedDefaultWeather(db);
      }
    } else if (sub === 'restore') {
```
(The final `} else if (sub === 'restore') {` line replaces the existing `} else if (sub === 'restore') {` so the new `else if (group === ...)` chain is inserted before it.)

> Note: GM-forced weather (`terraform`, `set`) updates the DB; the pinned embed refreshes on the next scheduler tick. Immediate redraw is a deferred polish item (the bot does not hold a client reference in this pure dispatch path).

- [ ] **Step 4: Run to verify it passes (and build, since the builder isn't unit-tested)**

Run: `npm test -- src/commands/gmWeather.test.ts && npm run build`
Expected: tests PASS (2); build clean.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts src/commands/gmWeather.test.ts
git commit -m "feat: add GM weather, biome, condition, climate, terraform commands"
```

---

### Task 13: Wire weather into startup and registration

**Files:**
- Modify: `src/events/ready.ts`
- Modify: `src/events/channelCreate.ts`
- Modify: `src/lib/env.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: `initWeather`, `tickWeather`, `buildWeatherDeps`, `getConfig`, `getPlanetClimate`, `setLocationBiome`, `parseLocationName` (existing).
- Produces: weather initialized + interval running on `ready`; new biome'd locations adopt their planet's default climate on auto-register.

- [ ] **Step 1: Add `WEATHER_INTERVAL fallback` is config-driven; update `src/events/ready.ts`**

After the existing transit `reconcile(...)` call, initialize weather and start the interval:
```ts
import { buildWeatherDeps } from '../discord/weatherDeps.js';
import { initWeather, tickWeather } from '../world/weather.js';
import { getConfig } from '../db/repositories/config.js';
```
and inside `execute`, after the transit reconcile:
```ts
    const weatherDeps = buildWeatherDeps(client, db);
    await initWeather(weatherDeps);
    const intervalSec = Number(getConfig(db, 'weather_interval_seconds') ?? 900);
    setInterval(() => { void tickWeather(weatherDeps); }, intervalSec * 1000);
```

- [ ] **Step 2: Apply planet default climate on auto-register — update `src/events/channelCreate.ts`**

After a successful `syncChannelCreated` registration (where `res.registered` is true, alongside the existing `hideChannel`/GM-grant), set the location's biome from the planet's climate if configured:
```ts
import { getPlanetClimate } from '../db/repositories/planetClimates.js';
import { setLocationBiome } from '../db/repositories/locations.js';
import { parseLocationName } from '../lib/ids.js';
```
and inside the `if (res.registered) { ... }` block, after hiding/granting:
```ts
      const parsed = parseLocationName(channel.name);
      const climate = parsed ? getPlanetClimate(db, parsed.planet) : undefined;
      if (climate) setLocationBiome(db, channel.id, climate);
```

- [ ] **Step 3: Document the two new config keys** — no env change needed (they live in the `config` repo with defaults). Confirm `src/lib/env.ts` is unchanged; this step is a no-op verification (the keys default in code: 900 / 600).

- [ ] **Step 4: Build, lint, and run the whole suite**

Run:
```bash
npm run build && npm run lint && npm test
```
Expected: build clean, lint clean, all tests PASS (Phase 1 + all new weather tests).

- [ ] **Step 5: Update `README.md`** — add a "Weather (Phase 2A)" subsection under the Game section documenting: biomes/conditions, `/gm weather seed-defaults` to get started, `/gm planet`/`climate`, `/gm weather terraform`, the travel effects (slows/blocks), the interval/announce-ttl config keys, and `/weather`.

```markdown
### Weather (Phase 2A)

Locations can have a **biome**; biome'd locations get live weather that changes on
an interval (default 15 min) via a per-biome Markov model — locale-appropriate
(deserts get sandstorms, not snow). Weather affects travel: the **worst of your
origin and destination** conditions applies (storms slow you; some conditions block
travel entirely). Each condition also carries combat/loot modifiers used by later
phases.

**GM setup**
- `/gm weather seed-defaults` — create a starter catalog (temperate + arctic biomes).
- `/gm weather climate planet:<name> biome:<biome>` — default biome for that planet's
  locations as they're created.
- `/gm weather terraform location:<channel> biome:<biome>` — set/change one location's
  biome; `/gm weather terraform-planet` for a whole planet.
- `/gm condition add ...`, `/gm biome add|condition|transition ...` — author your own.
- Tuning lives in config: `weather_interval_seconds` (default 900),
  `weather_announcement_ttl_seconds` (default 600).

**Players**
- `/weather` — current conditions and travel effect where you stand.
- A pinned weather embed in each location updates in place; transient announcements
  post when the weather shifts and auto-delete after the TTL.
```

- [ ] **Step 6: Commit**

```bash
git add src/events/ready.ts src/events/channelCreate.ts README.md
git commit -m "feat: initialize weather on startup and apply planet climate on registration"
```

---

## Deployment note

After deploying, run `npm run deploy` to register the new `/weather` command and the
expanded `/gm` subcommands with Discord.

## Phase 2A acceptance

- A GM can `seed-defaults`, set a planet climate, and terraform locations; new
  channels in a climate'd planet adopt its biome automatically.
- Biome'd locations show live, locale-appropriate weather that advances on the
  interval and survives a restart (state is DB-truth; the interval restarts on
  `ready`).
- Weather affects travel: storms slow `/move` (worst-of multiplier), blocking
  conditions remove destinations / weather a player in.
- `/weather` reports current conditions; a pinned embed updates in place and
  transient announcements auto-delete.
- combat/loot/discovery modifiers are stored on conditions, untouched by this slice's logic (combat→Phase 4, loot→Phase 3, discovery→Phase 2B Map).
- All domain logic is covered by passing unit tests against in-memory SQLite.
