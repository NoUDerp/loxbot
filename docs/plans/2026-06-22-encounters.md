# Encounters (Phase 4A-2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GM-defined per-biome monsters/ruins with depleting spawn pools; `/hunt` and `/pillage` resolve a risk roll that drops loot on a win and can kill (corpse + respawn) on a loss.

**Architecture:** Three repositories (`biomeEncounters`, `encounterLoot`, `encounterSpawns`) + a pure `world/encounters.ts` (`settleSpawn`/`availableEncounters`/`resolveEncounter`) + `/hunt` and `/pillage` over a shared `discord/encounterFlow.ts` + GM tooling. Mirrors the 3B mining structure (per-biome defs + per-location lazily-regenerating pools) and reuses 2A `combat_modifier`, 3A `giveItem`, and 4A-1 `killPlayer`/corpses.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js. Time injected as `now: number`; randomness injected as `rng: () => number` (`[0,1)`). No `Date.now()`/`Math.random()` in those modules.
- A globally-unique encounter `id` + a `biome` field (like recipes); `encounter_loot` and `encounter_spawns` key on `encounter_id`. `kind` is `'monster'` or `'ruin'`.
- Spawn regen is **lazy** (on access), `dtMin = (now − last_update_at)/60000`, regenerating toward `max_spawns` only while below it; a spawn is consumed **only on a win**.
- `effSuccess = Math.min(1, success_chance / (combat_modifier ?? 1.0))`. Win → consume one spawn + per-loot-entry independent rolls (`rng() < drop_chance` → `giveItem`). Loss → `rng() < death_chance` → `killPlayer`; if `killPlayer` can't run (no respawn configured) treat as **escaped**.
- `resolveEncounter` is pure DB + `rng`; it returns the death location ids so the COMMAND swaps Discord channel views (mirrors `killPlayer`). The win path (spawn decrement + loot) runs in one `db.transaction`. Fixed rng-call order (success roll → loot rolls on win / death roll on loss) for deterministic tests.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) biome_encounters, encounter_loot, encounter_spawns
    repositories/
      biomeEncounters.ts            (new) encounter definitions
      encounterLoot.ts              (new) loot-table lines
      encounterSpawns.ts            (new) per-location spawn pools
  world/
    encounters.ts                   (new) settleSpawn / availableEncounters / resolveEncounter
  discord/
    encounterFlow.ts                (new) shared /hunt + /pillage flow (uses discord.js)
  commands/
    hunt.ts                         (new) /hunt
    pillage.ts                      (new) /pillage
    gm.ts                           (modify) /gm encounter set|loot|remove|list, /gm spawn set
  types.ts                          (modify) BiomeEncounterRow, EncounterLootRow, EncounterSpawnRow, EncounterOutcome
README.md                          (modify) Encounters section
```

---

### Task 1: Schema + types + biomeEncounters repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/biomeEncounters.ts`
- Test: `src/db/repositories/biomeEncounters.test.ts`

**Interfaces:**
- Produces (types): `BiomeEncounterRow { id, biome, name, kind, success_chance, death_chance, max_spawns, regen_rate }`; `EncounterLootRow { encounter_id, item_id, drop_chance, qty }`; `EncounterSpawnRow { location_id, encounter_id, count, last_update_at }`.
- Produces (repo): `setBiomeEncounter(db, row: BiomeEncounterRow)` (upsert by id), `getBiomeEncounter(db, id): BiomeEncounterRow | undefined`, `listBiomeEncounters(db, biome?): BiomeEncounterRow[]`, `removeBiomeEncounter(db, id)`.

- [ ] **Step 1: Append the three tables to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS biome_encounters (
  id TEXT PRIMARY KEY,
  biome TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  success_chance REAL NOT NULL,
  death_chance REAL NOT NULL,
  max_spawns REAL NOT NULL,
  regen_rate REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS encounter_loot (
  encounter_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  drop_chance REAL NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (encounter_id, item_id)
);
CREATE TABLE IF NOT EXISTS encounter_spawns (
  location_id TEXT NOT NULL,
  encounter_id TEXT NOT NULL,
  count REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, encounter_id)
);
```

- [ ] **Step 2: Add types to `src/types.ts`**

```ts
export interface BiomeEncounterRow {
  id: string;
  biome: string;
  name: string;
  kind: string;
  success_chance: number;
  death_chance: number;
  max_spawns: number;
  regen_rate: number;
}
export interface EncounterLootRow { encounter_id: string; item_id: string; drop_chance: number; qty: number; }
export interface EncounterSpawnRow { location_id: string; encounter_id: string; count: number; last_update_at: number; }
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/biomeEncounters.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getBiomeEncounter, listBiomeEncounters, removeBiomeEncounter, setBiomeEncounter } from './biomeEncounters.js';
import type { BiomeEncounterRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const wolf: BiomeEncounterRow = { id: 'wolf', biome: 'waste', name: 'Rust Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.3, max_spawns: 5, regen_rate: 1 };
const vault: BiomeEncounterRow = { id: 'vault', biome: 'ruins', name: 'Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.1, max_spawns: 2, regen_rate: 0.5 };

describe('biomeEncounters repo', () => {
  it('sets, reads, and lists by biome', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    setBiomeEncounter(db, vault);
    expect(getBiomeEncounter(db, 'wolf')).toMatchObject({ name: 'Rust Wolf', kind: 'monster', success_chance: 0.6 });
    expect(listBiomeEncounters(db, 'waste')).toHaveLength(1);
    expect(listBiomeEncounters(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    setBiomeEncounter(db, { ...wolf, death_chance: 0.5 });
    expect(getBiomeEncounter(db, 'wolf')?.death_chance).toBe(0.5);
    expect(listBiomeEncounters(db)).toHaveLength(1);
  });
  it('removes an encounter', () => {
    const db = freshDb();
    setBiomeEncounter(db, wolf);
    removeBiomeEncounter(db, 'wolf');
    expect(getBiomeEncounter(db, 'wolf')).toBeUndefined();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/biomeEncounters.test.ts`
Expected: FAIL — cannot find module `./biomeEncounters.js`.

- [ ] **Step 5: Implement `src/db/repositories/biomeEncounters.ts`**

```ts
import type { BiomeEncounterRow, Db } from '../../types.js';

export function setBiomeEncounter(db: Db, row: BiomeEncounterRow): void {
  db.prepare(
    `INSERT INTO biome_encounters (id, biome, name, kind, success_chance, death_chance, max_spawns, regen_rate)
     VALUES (@id, @biome, @name, @kind, @success_chance, @death_chance, @max_spawns, @regen_rate)
     ON CONFLICT(id) DO UPDATE SET
       biome = excluded.biome, name = excluded.name, kind = excluded.kind,
       success_chance = excluded.success_chance, death_chance = excluded.death_chance,
       max_spawns = excluded.max_spawns, regen_rate = excluded.regen_rate`,
  ).run(row);
}

export function getBiomeEncounter(db: Db, id: string): BiomeEncounterRow | undefined {
  return db.prepare('SELECT * FROM biome_encounters WHERE id = ?').get(id) as BiomeEncounterRow | undefined;
}

export function listBiomeEncounters(db: Db, biome?: string): BiomeEncounterRow[] {
  if (biome === undefined) return db.prepare('SELECT * FROM biome_encounters ORDER BY id').all() as BiomeEncounterRow[];
  return db.prepare('SELECT * FROM biome_encounters WHERE biome = ? ORDER BY id').all(biome) as BiomeEncounterRow[];
}

export function removeBiomeEncounter(db: Db, id: string): void {
  db.prepare('DELETE FROM biome_encounters WHERE id = ?').run(id);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/biomeEncounters.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/biomeEncounters.ts src/db/repositories/biomeEncounters.test.ts
git commit -m "feat: add biome encounters schema, types, and repository"
```

---

### Task 2: Encounter loot repository

**Files:**
- Create: `src/db/repositories/encounterLoot.ts`
- Test: `src/db/repositories/encounterLoot.test.ts`

**Interfaces:**
- Consumes: `Db`, `EncounterLootRow`.
- Produces: `setEncounterLoot(db, encounterId, itemId, dropChance, qty)` (upsert), `listEncounterLoot(db, encounterId): EncounterLootRow[]`, `removeEncounterLoot(db, encounterId)` (delete all lines for an encounter).

- [ ] **Step 1: Write the failing test** in `src/db/repositories/encounterLoot.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { listEncounterLoot, removeEncounterLoot, setEncounterLoot } from './encounterLoot.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('encounterLoot repo', () => {
  it('sets and lists loot lines for an encounter', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    setEncounterLoot(db, 'wolf', 'fang', 0.2, 2);
    expect(listEncounterLoot(db, 'wolf').map((l) => l.item_id).sort()).toEqual(['fang', 'pelt']);
  });
  it('upserts a line on the same (encounter, item)', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    setEncounterLoot(db, 'wolf', 'pelt', 0.5, 3);
    const lines = listEncounterLoot(db, 'wolf');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ drop_chance: 0.5, qty: 3 });
  });
  it('removes all loot lines for an encounter', () => {
    const db = freshDb();
    setEncounterLoot(db, 'wolf', 'pelt', 0.8, 1);
    removeEncounterLoot(db, 'wolf');
    expect(listEncounterLoot(db, 'wolf')).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/encounterLoot.test.ts`
Expected: FAIL — cannot find module `./encounterLoot.js`.

- [ ] **Step 3: Implement `src/db/repositories/encounterLoot.ts`**

```ts
import type { Db, EncounterLootRow } from '../../types.js';

export function setEncounterLoot(db: Db, encounterId: string, itemId: string, dropChance: number, qty: number): void {
  db.prepare(
    `INSERT INTO encounter_loot (encounter_id, item_id, drop_chance, qty)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(encounter_id, item_id) DO UPDATE SET drop_chance = excluded.drop_chance, qty = excluded.qty`,
  ).run(encounterId, itemId, dropChance, qty);
}

export function listEncounterLoot(db: Db, encounterId: string): EncounterLootRow[] {
  return db.prepare('SELECT * FROM encounter_loot WHERE encounter_id = ? ORDER BY item_id').all(encounterId) as EncounterLootRow[];
}

export function removeEncounterLoot(db: Db, encounterId: string): void {
  db.prepare('DELETE FROM encounter_loot WHERE encounter_id = ?').run(encounterId);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/encounterLoot.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/encounterLoot.ts src/db/repositories/encounterLoot.test.ts
git commit -m "feat: add encounter loot repository"
```

---

### Task 3: Encounter spawns repository

**Files:**
- Create: `src/db/repositories/encounterSpawns.ts`
- Test: `src/db/repositories/encounterSpawns.test.ts`

**Interfaces:**
- Consumes: `Db`, `EncounterSpawnRow`.
- Produces: `getSpawn(db, locationId, encounterId): EncounterSpawnRow | undefined`, `upsertSpawn(db, locationId, encounterId, count, lastUpdateAt)`.

- [ ] **Step 1: Write the failing test** in `src/db/repositories/encounterSpawns.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getSpawn, upsertSpawn } from './encounterSpawns.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('encounterSpawns repo', () => {
  it('creates and reads a spawn pool', () => {
    const db = freshDb();
    upsertSpawn(db, 'loc1', 'wolf', 5, 1000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 5, last_update_at: 1000 });
    expect(getSpawn(db, 'loc1', 'none')).toBeUndefined();
  });
  it('upserts count + timestamp', () => {
    const db = freshDb();
    upsertSpawn(db, 'loc1', 'wolf', 5, 1000);
    upsertSpawn(db, 'loc1', 'wolf', 2.5, 9000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 2.5, last_update_at: 9000 });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/encounterSpawns.test.ts`
Expected: FAIL — cannot find module `./encounterSpawns.js`.

- [ ] **Step 3: Implement `src/db/repositories/encounterSpawns.ts`**

```ts
import type { Db, EncounterSpawnRow } from '../../types.js';

export function getSpawn(db: Db, locationId: string, encounterId: string): EncounterSpawnRow | undefined {
  return db.prepare('SELECT * FROM encounter_spawns WHERE location_id = ? AND encounter_id = ?').get(locationId, encounterId) as EncounterSpawnRow | undefined;
}

export function upsertSpawn(db: Db, locationId: string, encounterId: string, count: number, lastUpdateAt: number): void {
  db.prepare(
    `INSERT INTO encounter_spawns (location_id, encounter_id, count, last_update_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(location_id, encounter_id) DO UPDATE SET count = excluded.count, last_update_at = excluded.last_update_at`,
  ).run(locationId, encounterId, count, lastUpdateAt);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/encounterSpawns.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/encounterSpawns.ts src/db/repositories/encounterSpawns.test.ts
git commit -m "feat: add encounter spawns repository"
```

---

### Task 4: Spawn regen + available encounters (reads)

**Files:**
- Create: `src/world/encounters.ts` (reads this task; `resolveEncounter` appended in Task 5)
- Test: `src/world/encountersReads.test.ts`

**Interfaces:**
- Consumes: `getPlayer` (players); `getLocation` (locations); `getBiomeEncounter`/`listBiomeEncounters` (biomeEncounters); `getSpawn`/`upsertSpawn` (encounterSpawns); `Db`/`BiomeEncounterRow`.
- Produces: `settleSpawn(db, locationId, encounterId, now): void`; `availableEncounters(db, userId, method, now): BiomeEncounterRow[]`.

- [ ] **Step 1: Write the failing test** in `src/world/encountersReads.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { availableEncounters, settleSpawn } from './encounters.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
  setLocationBiome(db, 'loc1', 'waste');
  setBiomeEncounter(db, { id: 'wolf', biome: 'waste', name: 'Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.3, max_spawns: 5, regen_rate: 1 });
  setBiomeEncounter(db, { id: 'vault', biome: 'waste', name: 'Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.1, max_spawns: 2, regen_rate: 0.5 });
  setBiomeEncounter(db, { id: 'kraken', biome: 'ocean', name: 'Kraken', kind: 'monster', success_chance: 0.4, death_chance: 0.5, max_spawns: 1, regen_rate: 0.1 });
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('settleSpawn', () => {
  it('lazily creates the pool at max_spawns on first access', () => {
    const db = world();
    settleSpawn(db, 'loc1', 'wolf', 1000);
    expect(getSpawn(db, 'loc1', 'wolf')).toMatchObject({ count: 5, last_update_at: 1000 });
  });
  it('regenerates toward max and caps', () => {
    const db = world();
    upsertSpawn(db, 'loc1', 'wolf', 2, 0);
    settleSpawn(db, 'loc1', 'wolf', 2 * MIN);   // +2 → 4
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(4);
    upsertSpawn(db, 'loc1', 'wolf', 4.5, 0);
    settleSpawn(db, 'loc1', 'wolf', 2 * MIN);   // 4.5+2 capped to 5
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(5);
  });
});

describe('availableEncounters', () => {
  it('filters by location biome, kind, and settled count >= 1', () => {
    const db = world();
    expect(availableEncounters(db, 'u1', 'monster', 1000).map((e) => e.id)).toEqual(['wolf']); // ocean kraken excluded (wrong biome)
    expect(availableEncounters(db, 'u1', 'ruin', 1000).map((e) => e.id)).toEqual(['vault']);
  });
  it('excludes an encounter whose pool is below 1', () => {
    const db = world();
    upsertSpawn(db, 'loc1', 'wolf', 0, 1000); // depleted, no regen yet at the same instant
    expect(availableEncounters(db, 'u1', 'monster', 1000).map((e) => e.id)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/encountersReads.test.ts`
Expected: FAIL — cannot find module `./encounters.js`.

- [ ] **Step 3: Implement `src/world/encounters.ts`** (reads)

```ts
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getBiomeEncounter, listBiomeEncounters } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import type { BiomeEncounterRow, Db } from '../types.js';

const MS_PER_MIN = 60000;

export function settleSpawn(db: Db, locationId: string, encounterId: string, now: number): void {
  const enc = getBiomeEncounter(db, encounterId);
  if (!enc) return;
  const spawn = getSpawn(db, locationId, encounterId);
  if (!spawn) {
    upsertSpawn(db, locationId, encounterId, enc.max_spawns, now);
    return;
  }
  const dtMin = (now - spawn.last_update_at) / MS_PER_MIN;
  if (dtMin <= 0) return;
  const count = spawn.count < enc.max_spawns ? Math.min(enc.max_spawns, spawn.count + enc.regen_rate * dtMin) : spawn.count;
  upsertSpawn(db, locationId, encounterId, count, now);
}

export function availableEncounters(db: Db, userId: string, method: string, now: number): BiomeEncounterRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  const loc = player.current_location_id;
  const biome = getLocation(db, loc)?.biome;
  if (!biome) return [];
  return listBiomeEncounters(db, biome)
    .filter((e) => e.kind === method)
    .filter((e) => {
      settleSpawn(db, loc, e.id, now);
      return (getSpawn(db, loc, e.id)?.count ?? 0) >= 1;
    });
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/encountersReads.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/encounters.ts src/world/encountersReads.test.ts
git commit -m "feat: add spawn regen and available-encounters reads"
```

---

### Task 5: `resolveEncounter`

**Files:**
- Modify: `src/world/encounters.ts` (append), `src/types.ts` (add `EncounterOutcome`)
- Test: `src/world/resolveEncounter.test.ts`

**Interfaces:**
- Consumes: `getLocation`; `conditionFor` (weatherEffects); `getBiomeEncounter`/`getSpawn`/`upsertSpawn`; `listEncounterLoot` (encounterLoot); `giveItem` (inventory); `killPlayer` (death); `settleSpawn` (Task 4).
- Produces (type): `EncounterOutcome = { outcome: 'rejected'; reason: string } | { outcome: 'escaped' } | { outcome: 'won'; drops: { itemId: string; qty: number }[] } | { outcome: 'died'; corpseId: number; fromLocationId: string; respawnLocationId: string }`. (resolver): `resolveEncounter(db, userId, method, encounterId, now, rng): EncounterOutcome`.

- [ ] **Step 1: Add `EncounterOutcome` to `src/types.ts`**

```ts
export type EncounterOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'escaped' }
  | { outcome: 'won'; drops: { itemId: string; qty: number }[] }
  | { outcome: 'died'; corpseId: number; fromLocationId: string; respawnLocationId: string };
```

- [ ] **Step 2: Write the failing test** in `src/world/resolveEncounter.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { setRespawnLocationId } from '../db/repositories/config.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { setEncounterLoot } from '../db/repositories/encounterLoot.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { resolveEncounter } from './encounters.js';

// rng stub returning a scripted sequence
function seq(values: number[]): () => number {
  let i = 0;
  return () => values[i++] ?? 1;
}
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
  setLocationBiome(db, 'loc1', 'waste');
  upsertLocation(db, { id: 'medbay', planet: 'P', place: 'medbay', name: 'Medbay', now: 0 });
  setRespawnLocationId(db, 'medbay');
  defineItem(db, { id: 'pelt', name: 'Pelt', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'fang', name: 'Fang', description: '', rarity: 'rare', value: 9, kind: 'material', is_unique: 0, max_stack: 0 });
  setBiomeEncounter(db, { id: 'wolf', biome: 'waste', name: 'Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.5, max_spawns: 5, regen_rate: 0 });
  setEncounterLoot(db, 'wolf', 'pelt', 0.9, 2);
  setEncounterLoot(db, 'wolf', 'fang', 0.2, 1);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
  upsertSpawn(db, 'loc1', 'wolf', 3, 0);
  return db;
}

describe('resolveEncounter', () => {
  it('win: consumes a spawn and drops loot per the rng rolls', () => {
    const db = world();
    // listEncounterLoot is ORDER BY item_id, so loot rolls in order: fang (chance 0.2), then pelt (chance 0.9).
    // rng: success(0.1 < 0.6) → win; fang(0.5 >= 0.2) → no drop; pelt(0.1 < 0.9) → drop.
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.1, 0.5, 0.1]));
    expect(out).toEqual({ outcome: 'won', drops: [{ itemId: 'pelt', qty: 2 }] });
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(2);
    expect(getStack(db, 'player', 'u1', 'pelt')?.quantity).toBe(2);
    expect(getStack(db, 'player', 'u1', 'fang')).toBeUndefined();
  });
  it('escape: a loss below death_chance threshold leaves spawn intact, no death', () => {
    const db = world();
    // rng: success(0.9 >= 0.6) → loss; death(0.9 >= 0.5) → escape
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.9, 0.9]));
    expect(out).toEqual({ outcome: 'escaped' });
    expect(getSpawn(db, 'loc1', 'wolf')?.count).toBe(3); // not consumed
  });
  it('death: a loss within death_chance kills the player (corpse + respawn)', () => {
    const db = world();
    // rng: success(0.9 >= 0.6) → loss; death(0.1 < 0.5) → die
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.9, 0.1]));
    expect(out.outcome).toBe('died');
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('medbay');
    expect(listCorpsesAt(db, 'loc1')).toHaveLength(1);
  });
  it('combat_modifier lowers effSuccess (a storm turns a marginal win into a loss)', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈️', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 2, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'loc1', 'storm', 0);
    // effSuccess = 0.6 / 2 = 0.3; rng 0.5 >= 0.3 → loss; death 0.9 → escape
    const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.5, 0.9]));
    expect(out.outcome).toBe('escaped');
  });
  it('rejects wrong kind, wrong biome, and depleted pools', () => {
    const db = world();
    expect(resolveEncounter(db, 'u1', 'ruin', 'wolf', 1000, seq([0])).outcome).toBe('rejected'); // wolf is a monster
    upsertSpawn(db, 'loc1', 'wolf', 0, 1000);
    expect(resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0])).outcome).toBe('rejected'); // depleted
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/resolveEncounter.test.ts`
Expected: FAIL — `resolveEncounter` not exported.

- [ ] **Step 4: Append to `src/world/encounters.ts`**

Add to the import block (merge): `conditionFor` from `'./weatherEffects.js'`; `listEncounterLoot` from `'../db/repositories/encounterLoot.js'`; `giveItem` from `'./inventory.js'`; `killPlayer` from `'./death.js'`; add `EncounterOutcome` to the `'../types.js'` type import.
```ts
export function resolveEncounter(db: Db, userId: string, method: string, encounterId: string, now: number, rng: () => number): EncounterOutcome {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { outcome: 'rejected', reason: 'You are in no state to do that here.' };
  }
  const loc = player.current_location_id;
  const enc = getBiomeEncounter(db, encounterId);
  if (!enc || enc.biome !== getLocation(db, loc)?.biome || enc.kind !== method) {
    return { outcome: 'rejected', reason: 'There is nothing like that to face here.' };
  }
  settleSpawn(db, loc, encounterId, now);
  const spawn = getSpawn(db, loc, encounterId);
  if (!spawn || spawn.count < 1) return { outcome: 'rejected', reason: 'There are none left here right now.' };

  const combatMod = conditionFor(db, loc)?.combat_modifier ?? 1.0;
  const effSuccess = Math.min(1, enc.success_chance / combatMod);
  if (rng() < effSuccess) {
    const drops: { itemId: string; qty: number }[] = [];
    db.transaction(() => {
      upsertSpawn(db, loc, encounterId, spawn.count - 1, now);
      for (const l of listEncounterLoot(db, encounterId)) {
        if (rng() < l.drop_chance) {
          const r = giveItem(db, { type: 'player', id: userId }, l.item_id, l.qty, now);
          if (r.ok) drops.push({ itemId: l.item_id, qty: l.qty });
        }
      }
    })();
    return { outcome: 'won', drops };
  }
  if (rng() < enc.death_chance) {
    const death = killPlayer(db, userId, now);
    if (death.ok) {
      return { outcome: 'died', corpseId: death.corpseId!, fromLocationId: death.fromLocationId!, respawnLocationId: death.respawnLocationId! };
    }
  }
  return { outcome: 'escaped' };
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/resolveEncounter.test.ts src/world/encountersReads.test.ts`
Expected: PASS (resolve 5 + reads 4).

- [ ] **Step 6: Commit**

```bash
git add src/world/encounters.ts src/types.ts src/world/resolveEncounter.test.ts
git commit -m "feat: add resolveEncounter (risk roll, loot, death)"
```

---

### Task 6: `/hunt` and `/pillage` commands

**Files:**
- Create: `src/discord/encounterFlow.ts`, `src/commands/hunt.ts`, `src/commands/pillage.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `availableEncounters`, `resolveEncounter`, `getItemDef`, `buildMovementDeps`, `Command`, discord.js components.
- Produces: `runEncounter(interaction, method): Promise<void>`; default-exported `Command` for `/hunt` and `/pillage`.

- [ ] **Step 1: Implement `src/discord/encounterFlow.ts`**

(Shared flow — lives in `discord/`, NOT `commands/`. Mirror `src/commands/drop.ts`'s select/collector pattern; on death do the channel-view swap via `buildMovementDeps` and a PUBLIC death notice. `resolveEncounter` re-validates server-side. Read `drop.ts` + `src/commands/gm.ts`'s `move`/`kill` view-swap first.)
```ts
import { ActionRowBuilder, ComponentType, StringSelectMenuBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { buildMovementDeps } from './movementDeps.js';
import { availableEncounters, resolveEncounter } from '../world/encounters.js';

async function resolveAndReport(interaction: ChatInputCommandInteraction, method: string, encounterId: string, name: string): Promise<string> {
  const db = getDb();
  const userId = interaction.user.id;
  const out = resolveEncounter(db, userId, method, encounterId, Date.now(), Math.random);
  if (out.outcome === 'rejected') return out.reason;
  if (out.outcome === 'escaped') return `You lose the fight with ${name} but barely escape with your life.`;
  if (out.outcome === 'won') {
    const loot = out.drops.map((d) => `${d.qty}× ${getItemDef(db, d.itemId)?.name ?? d.itemId}`).join(', ');
    return `You best the ${name}! ${loot ? `Loot: ${loot}.` : 'You find nothing of value.'}`;
  }
  // died
  const deps = buildMovementDeps(interaction.client, db);
  await deps.revokeView(userId, out.fromLocationId);
  await deps.grantView(userId, out.respawnLocationId);
  await deps.announce(out.fromLocationId, `💀 ${interaction.user} is slain by ${name}. Their corpse remains.`);
  return 'You are slain. You awaken at the respawn point — your corpse lies where you fell.';
}

export async function runEncounter(interaction: ChatInputCommandInteraction, method: string): Promise<void> {
  const db = getDb();
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.reply({ content: 'You must be at a location to do that.', ephemeral: true });
    return;
  }
  const verb = method === 'monster' ? 'hunt' : 'pillage';
  const options = availableEncounters(db, userId, method, Date.now());
  if (options.length === 0) {
    await interaction.reply({ content: `There is nothing to ${verb} here.`, ephemeral: true });
    return;
  }
  if (options.length === 1) {
    await interaction.reply({ content: await resolveAndReport(interaction, method, options[0].id, options[0].name), ephemeral: true });
    return;
  }
  const select = new StringSelectMenuBuilder().setCustomId('encounter:pick').setPlaceholder(`What to ${verb}?`)
    .addOptions(options.slice(0, 25).map((e) => ({ label: e.name, value: e.id })));
  await interaction.reply({ content: `Choose your target:`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
  const reply = await interaction.fetchReply();
  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
  collector.on('collect', async (i) => {
    collector.stop('done');
    await i.deferUpdate();
    const enc = options.find((e) => e.id === i.values[0]);
    const content = enc ? await resolveAndReport(interaction, method, enc.id, enc.name) : 'That target is gone.';
    await interaction.editReply({ content, components: [] });
  });
  collector.on('end', async (_c, reason) => {
    if (reason !== 'done') await interaction.editReply({ content: 'You stand down (timed out).', components: [] }).catch(() => {});
  });
}
```

- [ ] **Step 2: Implement `src/commands/hunt.ts` and `src/commands/pillage.ts`**

`src/commands/hunt.ts`:
```ts
import { SlashCommandBuilder } from 'discord.js';
import { runEncounter } from '../discord/encounterFlow.js';
import type { Command } from '../types.js';

const hunt: Command = {
  data: new SlashCommandBuilder().setName('hunt').setDescription('Hunt a monster at your location.'),
  async execute(interaction) {
    await runEncounter(interaction, 'monster');
  },
};
export default hunt;
```
`src/commands/pillage.ts`:
```ts
import { SlashCommandBuilder } from 'discord.js';
import { runEncounter } from '../discord/encounterFlow.js';
import type { Command } from '../types.js';

const pillage: Command = {
  data: new SlashCommandBuilder().setName('pillage').setDescription('Pillage a ruin at your location.'),
  async execute(interaction) {
    await runEncounter(interaction, 'ruin');
  },
};
export default pillage;
```

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (Match the `ChatInputCommandInteraction` type to what `src/commands/drop.ts` uses for `runEncounter`'s parameter if it differs.)

- [ ] **Step 4: Commit**

```bash
git add src/discord/encounterFlow.ts src/commands/hunt.ts src/commands/pillage.ts
git commit -m "feat: add /hunt and /pillage commands"
```

---

### Task 7: GM encounter/spawn tooling + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `setBiomeEncounter`/`listBiomeEncounters`/`removeBiomeEncounter` (biomeEncounters); `setEncounterLoot`/`removeEncounterLoot` (encounterLoot); `upsertSpawn` (encounterSpawns); `getItemDef` (itemDefs).

- [ ] **Step 1: Add the `encounter` and `spawn` groups to the `/gm` builder in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first to match the group/dispatch/reply style. Add:
```ts
    .addSubcommandGroup((g) =>
      g.setName('encounter').setDescription('Monsters & ruins')
        .addSubcommand((s) => s.setName('set').setDescription('Create/update an encounter')
          .addStringOption((o) => o.setName('id').setDescription('Encounter id').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('name').setDescription('Display name').setRequired(true))
          .addStringOption((o) => o.setName('kind').setDescription('monster or ruin').setRequired(true)
            .addChoices({ name: 'monster', value: 'monster' }, { name: 'ruin', value: 'ruin' }))
          .addNumberOption((o) => o.setName('success').setDescription('Win chance 0..1').setRequired(true))
          .addNumberOption((o) => o.setName('death').setDescription('Death chance on loss 0..1').setRequired(true))
          .addNumberOption((o) => o.setName('max').setDescription('Max spawns').setRequired(true))
          .addNumberOption((o) => o.setName('regen').setDescription('Spawns per minute').setRequired(true)))
        .addSubcommand((s) => s.setName('loot').setDescription('Add/update a loot line')
          .addStringOption((o) => o.setName('encounter').setDescription('Encounter id').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addNumberOption((o) => o.setName('chance').setDescription('Drop chance 0..1').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Delete an encounter')
          .addStringOption((o) => o.setName('id').setDescription('Encounter id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List encounters')
          .addStringOption((o) => o.setName('biome').setDescription('Filter by biome'))))
    .addSubcommandGroup((g) =>
      g.setName('spawn').setDescription('Encounter spawn pools')
        .addSubcommand((s) => s.setName('set').setDescription('Override a location spawn pool')
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('encounter').setDescription('Encounter id').setRequired(true))
          .addNumberOption((o) => o.setName('count').setDescription('Spawn count').setRequired(true))))
```

- [ ] **Step 2: Add the dispatch branches in `src/commands/gm.ts`**

Add imports (merge): `import { listBiomeEncounters, removeBiomeEncounter, setBiomeEncounter } from '../db/repositories/biomeEncounters.js';`, `import { removeEncounterLoot, setEncounterLoot } from '../db/repositories/encounterLoot.js';`, `import { upsertSpawn } from '../db/repositories/encounterSpawns.js';` (`getItemDef` already imported). Add the branches alongside the other groups, following the `message` pattern. `Date.now()` is the spawn's `last_update_at`:
```ts
    } else if (group === 'encounter') {
      if (sub === 'set') {
        setBiomeEncounter(db, {
          id: interaction.options.getString('id', true),
          biome: interaction.options.getString('biome', true),
          name: interaction.options.getString('name', true),
          kind: interaction.options.getString('kind', true),
          success_chance: interaction.options.getNumber('success', true),
          death_chance: interaction.options.getNumber('death', true),
          max_spawns: interaction.options.getNumber('max', true),
          regen_rate: interaction.options.getNumber('regen', true),
        });
        message = 'Encounter set.';
      } else if (sub === 'loot') {
        const itemId = interaction.options.getString('item', true);
        if (!getItemDef(db, itemId)) message = `No such item "${itemId}".`;
        else {
          setEncounterLoot(db, interaction.options.getString('encounter', true), itemId, interaction.options.getNumber('chance', true), interaction.options.getInteger('qty', true));
          message = 'Loot line set.';
        }
      } else if (sub === 'remove') {
        const id = interaction.options.getString('id', true);
        db.transaction(() => { removeBiomeEncounter(db, id); removeEncounterLoot(db, id); })();
        message = 'Encounter removed.';
      } else {
        const rows = listBiomeEncounters(db, interaction.options.getString('biome') ?? undefined);
        message = rows.length
          ? rows.map((r) => `${r.id} — ${r.name} (${r.kind} @${r.biome}, win ${r.success_chance}, death ${r.death_chance})`).join('\n')
          : 'No encounters defined.';
      }
    } else if (group === 'spawn') {
      upsertSpawn(db, interaction.options.getChannel('location', true).id, interaction.options.getString('encounter', true), interaction.options.getNumber('count', true), Date.now());
      message = 'Spawn pool set.';
    }
```

- [ ] **Step 3: Update `README.md`** — add an "Encounters (Phase 4A-2)" section consistent with the existing per-phase sections:

```markdown
### Encounters (Phase 4A-2)

The wilds are dangerous. `/hunt` takes on a monster and `/pillage` raids a ruin at your
location (what's available depends on the biome). Win and you take loot; lose and you might
barely escape — or **die**, leaving your corpse (and everything on it) where you fell while you
respawn at the medbay. Monsters and ruins are a limited, slowly-replenishing supply, so a
picked-over area needs time to recover.

**GM setup:** `/gm encounter set id:<> biome:<> name:<> kind:<monster|ruin> success:<0..1>
death:<0..1> max:<n> regen:<n>`, `/gm encounter loot encounter:<id> item:<id> chance:<0..1>
qty:<n>` (item must exist), `/gm encounter list [biome]`, `/gm encounter remove id:<id>`, and
`/gm spawn set location:<chan> encounter:<id> count:<n>` to seed/override a pool. Harsher weather
(higher `combat_modifier`) lowers win chances. Configure a respawn point first (`/gm config
respawn`) so death works.
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm encounter and /gm spawn tooling, document encounters"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/hunt`, `/pillage`, and the new `/gm
encounter` / `/gm spawn` subcommands with Discord.

## Phase 4A-2 acceptance

- A GM defines per-biome encounters with loot tables and can seed spawn pools.
- `/hunt`/`/pillage` show what's available at the player's location (biome + kind + spawns),
  resolve a risk roll, and report won (with loot) / escaped / died.
- A win consumes one spawn and rolls per-item loot via `giveItem`; a loss may kill (corpse +
  respawn via `killPlayer`, with the command swapping channel views and posting a public death
  notice) or leave the player wounded; weather `combat_modifier` lowers the win chance.
- Spawns deplete and lazily regenerate (no timers); a loss never consumes a spawn; a lethal loss
  with no respawn configured resolves as escaped.
- All resolution is deterministic (injected `now`/`rng`) and unit-tested against in-memory
  SQLite; commands are thin adapters.
```
