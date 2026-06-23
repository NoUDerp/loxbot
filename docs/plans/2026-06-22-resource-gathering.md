# Resource Gathering & Mining (Phase 3B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Locations yield materials via `/mine` and `/gather` — per-biome resource templates with per-location shared depleting nodes, harvested through fixed-duration timed sessions whose yield is split among concurrent miners proportional to their mining time.

**Architecture:** Three repositories (`biomeResources`, `resourceNodes`, `miningSessions`) + a pure engine `world/mining.ts` (settle-on-event extraction, session lifecycle, restart sweep) + an injected `MiningDeps` adapter (announce results) + thin `/mine` `/gather` commands and GM tooling. Mirrors the Phase 2C transit reconcile/tick pattern and reuses Phase 3A `giveItem` and Phase 2A `loot_modifier`.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js. Time is injected (`now: number`); no `Date.now()`/`Math.random()` in those modules. **No randomness anywhere in mining** — extraction and regen are rate×time.
- A **node** is keyed `(location_id, item_id)`; a **biome resource** is keyed `(biome, item_id)`. `method` is `'mine'` or `'gather'`.
- All times are **milliseconds**; rates (`regen_rate`, `extraction_rate`) are **per minute** — convert with `Δt_min = (now − last_update_at) / 60000`.
- Settle invariant: `settleNode` runs **before** any change to a node's active-miner set (and on reads), so each inter-event interval has a constant split.
- Yield deposit = `floor(accrued × (conditionFor(location)?.loot_modifier ?? 1.0))`, via `giveItem`; a floored 0 deposits nothing.
- One active session per player (PK `player_id`). Writes spanning rows (settle+insert on start; settle+deposit+delete on finish) run inside `db.transaction`.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                          (modify) biome_resources, resource_nodes, mining_sessions
    repositories/
      biomeResources.ts                (new) per-biome templates
      resourceNodes.ts                 (new) per-location pool state
      miningSessions.ts                (new) active timed sessions
  world/
    mining.ts                          (new) pure engine: settleNode, startSession, complete/cancel, tick/reconcile, reads
  discord/
    miningDeps.ts                      (new) MiningDeps builder
    harvestFlow.ts                     (new) shared /mine + /gather interaction flow (uses discord.js)
  commands/
    mine.ts                            (new) /mine
    gather.ts                          (new) /gather
    gm.ts                              (modify) /gm resource set|remove|list, /gm node set
    move.ts                            (modify) cancelSession before moving
  events/
    ready.ts                           (modify) reconcileMining + tick interval
    guildMemberRemove.ts               (modify) delete session on leave
  types.ts                             (modify) BiomeResourceRow, ResourceNodeRow, MiningSessionRow, MiningDeps
README.md                             (modify) Gathering section
```

---

### Task 1: Schema + types + biomeResources repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/biomeResources.ts`
- Test: `src/db/repositories/biomeResources.test.ts`

**Interfaces:**
- Produces (types): `BiomeResourceRow { biome, item_id, method, max_amount, regen_rate, extraction_rate, session_seconds }`; `ResourceNodeRow { location_id, item_id, amount, last_update_at }`; `MiningSessionRow { player_id, location_id, item_id, method, started_at, ends_at, accrued }`; `MiningDeps { db: Db; now(): number; announce(channelId: string, message: string): Promise<void> }`.
- Produces (repo): `setBiomeResource(db, row: BiomeResourceRow)` (upsert), `getBiomeResource(db, biome, itemId): BiomeResourceRow | undefined`, `listBiomeResources(db, biome?): BiomeResourceRow[]`, `removeBiomeResource(db, biome, itemId)`.

- [ ] **Step 1: Append the three tables to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS biome_resources (
  biome TEXT NOT NULL,
  item_id TEXT NOT NULL,
  method TEXT NOT NULL,
  max_amount REAL NOT NULL,
  regen_rate REAL NOT NULL,
  extraction_rate REAL NOT NULL,
  session_seconds INTEGER NOT NULL,
  PRIMARY KEY (biome, item_id)
);
CREATE TABLE IF NOT EXISTS resource_nodes (
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  amount REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, item_id)
);
CREATE TABLE IF NOT EXISTS mining_sessions (
  player_id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  method TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  accrued REAL NOT NULL
);
```

- [ ] **Step 2: Add types to `src/types.ts`**

```ts
export interface BiomeResourceRow {
  biome: string;
  item_id: string;
  method: string;
  max_amount: number;
  regen_rate: number;
  extraction_rate: number;
  session_seconds: number;
}
export interface ResourceNodeRow { location_id: string; item_id: string; amount: number; last_update_at: number; }
export interface MiningSessionRow {
  player_id: string;
  location_id: string;
  item_id: string;
  method: string;
  started_at: number;
  ends_at: number;
  accrued: number;
}
export interface MiningDeps {
  db: Db;
  now(): number;
  announce(channelId: string, message: string): Promise<void>;
}
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/biomeResources.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getBiomeResource, listBiomeResources, removeBiomeResource, setBiomeResource } from './biomeResources.js';
import type { BiomeResourceRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const wood: BiomeResourceRow = { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 };
const iron: BiomeResourceRow = { biome: 'asteroid', item_id: 'iron', method: 'mine', max_amount: 50, regen_rate: 0.5, extraction_rate: 5, session_seconds: 900 };

describe('biomeResources repo', () => {
  it('sets, reads, and lists by biome', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    setBiomeResource(db, iron);
    expect(getBiomeResource(db, 'forest', 'wood')).toMatchObject({ method: 'gather', max_amount: 100, extraction_rate: 10 });
    expect(listBiomeResources(db, 'forest')).toHaveLength(1);
    expect(listBiomeResources(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    setBiomeResource(db, { ...wood, extraction_rate: 20 });
    expect(getBiomeResource(db, 'forest', 'wood')?.extraction_rate).toBe(20);
    expect(listBiomeResources(db, 'forest')).toHaveLength(1);
  });
  it('removes a resource', () => {
    const db = freshDb();
    setBiomeResource(db, wood);
    removeBiomeResource(db, 'forest', 'wood');
    expect(getBiomeResource(db, 'forest', 'wood')).toBeUndefined();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/biomeResources.test.ts`
Expected: FAIL — cannot find module `./biomeResources.js`.

- [ ] **Step 5: Implement `src/db/repositories/biomeResources.ts`**

```ts
import type { BiomeResourceRow, Db } from '../../types.js';

export function setBiomeResource(db: Db, row: BiomeResourceRow): void {
  db.prepare(
    `INSERT INTO biome_resources (biome, item_id, method, max_amount, regen_rate, extraction_rate, session_seconds)
     VALUES (@biome, @item_id, @method, @max_amount, @regen_rate, @extraction_rate, @session_seconds)
     ON CONFLICT(biome, item_id) DO UPDATE SET
       method = excluded.method, max_amount = excluded.max_amount, regen_rate = excluded.regen_rate,
       extraction_rate = excluded.extraction_rate, session_seconds = excluded.session_seconds`,
  ).run(row);
}

export function getBiomeResource(db: Db, biome: string, itemId: string): BiomeResourceRow | undefined {
  return db.prepare('SELECT * FROM biome_resources WHERE biome = ? AND item_id = ?').get(biome, itemId) as BiomeResourceRow | undefined;
}

export function listBiomeResources(db: Db, biome?: string): BiomeResourceRow[] {
  if (biome === undefined) return db.prepare('SELECT * FROM biome_resources ORDER BY biome, item_id').all() as BiomeResourceRow[];
  return db.prepare('SELECT * FROM biome_resources WHERE biome = ? ORDER BY item_id').all(biome) as BiomeResourceRow[];
}

export function removeBiomeResource(db: Db, biome: string, itemId: string): void {
  db.prepare('DELETE FROM biome_resources WHERE biome = ? AND item_id = ?').run(biome, itemId);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/biomeResources.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/biomeResources.ts src/db/repositories/biomeResources.test.ts
git commit -m "feat: add biome resources schema, types, and repository"
```

---

### Task 2: Resource nodes repository

**Files:**
- Create: `src/db/repositories/resourceNodes.ts`
- Test: `src/db/repositories/resourceNodes.test.ts`

**Interfaces:**
- Consumes: `Db`, `ResourceNodeRow`.
- Produces: `getNode(db, locationId, itemId): ResourceNodeRow | undefined`, `upsertNode(db, locationId, itemId, amount, lastUpdateAt)`.

- [ ] **Step 1: Write the failing test** in `src/db/repositories/resourceNodes.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getNode, upsertNode } from './resourceNodes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('resourceNodes repo', () => {
  it('creates and reads a node', () => {
    const db = freshDb();
    upsertNode(db, 'loc1', 'wood', 100, 1000);
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ location_id: 'loc1', item_id: 'wood', amount: 100, last_update_at: 1000 });
    expect(getNode(db, 'loc1', 'iron')).toBeUndefined();
  });
  it('upserts amount and timestamp', () => {
    const db = freshDb();
    upsertNode(db, 'loc1', 'wood', 100, 1000);
    upsertNode(db, 'loc1', 'wood', 42.5, 5000);
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ amount: 42.5, last_update_at: 5000 });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/resourceNodes.test.ts`
Expected: FAIL — cannot find module `./resourceNodes.js`.

- [ ] **Step 3: Implement `src/db/repositories/resourceNodes.ts`**

```ts
import type { Db, ResourceNodeRow } from '../../types.js';

export function getNode(db: Db, locationId: string, itemId: string): ResourceNodeRow | undefined {
  return db.prepare('SELECT * FROM resource_nodes WHERE location_id = ? AND item_id = ?').get(locationId, itemId) as ResourceNodeRow | undefined;
}

export function upsertNode(db: Db, locationId: string, itemId: string, amount: number, lastUpdateAt: number): void {
  db.prepare(
    `INSERT INTO resource_nodes (location_id, item_id, amount, last_update_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(location_id, item_id) DO UPDATE SET amount = excluded.amount, last_update_at = excluded.last_update_at`,
  ).run(locationId, itemId, amount, lastUpdateAt);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/resourceNodes.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/resourceNodes.ts src/db/repositories/resourceNodes.test.ts
git commit -m "feat: add resource nodes repository"
```

---

### Task 3: Mining sessions repository

**Files:**
- Create: `src/db/repositories/miningSessions.ts`
- Test: `src/db/repositories/miningSessions.test.ts`

**Interfaces:**
- Consumes: `Db`, `MiningSessionRow`.
- Produces: `getSession(db, playerId): MiningSessionRow | undefined`, `insertSession(db, row: MiningSessionRow)`, `setSessionAccrued(db, playerId, accrued)`, `deleteSession(db, playerId)`, `listSessions(db): MiningSessionRow[]` (all active), `listSessionsAtNode(db, locationId, itemId): MiningSessionRow[]`.

- [ ] **Step 1: Write the failing test** in `src/db/repositories/miningSessions.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  deleteSession, getSession, insertSession, listSessions, listSessionsAtNode, setSessionAccrued,
} from './miningSessions.js';
import type { MiningSessionRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
function session(playerId: string, itemId = 'wood', locationId = 'loc1'): MiningSessionRow {
  return { player_id: playerId, location_id: locationId, item_id: itemId, method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('miningSessions repo', () => {
  it('inserts, reads, updates accrued, deletes', () => {
    const db = freshDb();
    insertSession(db, session('u1'));
    expect(getSession(db, 'u1')).toMatchObject({ item_id: 'wood', accrued: 0 });
    setSessionAccrued(db, 'u1', 12.5);
    expect(getSession(db, 'u1')?.accrued).toBe(12.5);
    deleteSession(db, 'u1');
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('lists all sessions and sessions at a node', () => {
    const db = freshDb();
    insertSession(db, session('u1', 'wood'));
    insertSession(db, session('u2', 'wood'));
    insertSession(db, session('u3', 'iron'));
    expect(listSessions(db)).toHaveLength(3);
    expect(listSessionsAtNode(db, 'loc1', 'wood').map((s) => s.player_id).sort()).toEqual(['u1', 'u2']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/miningSessions.test.ts`
Expected: FAIL — cannot find module `./miningSessions.js`.

- [ ] **Step 3: Implement `src/db/repositories/miningSessions.ts`**

```ts
import type { Db, MiningSessionRow } from '../../types.js';

export function getSession(db: Db, playerId: string): MiningSessionRow | undefined {
  return db.prepare('SELECT * FROM mining_sessions WHERE player_id = ?').get(playerId) as MiningSessionRow | undefined;
}

export function insertSession(db: Db, row: MiningSessionRow): void {
  db.prepare(
    `INSERT INTO mining_sessions (player_id, location_id, item_id, method, started_at, ends_at, accrued)
     VALUES (@player_id, @location_id, @item_id, @method, @started_at, @ends_at, @accrued)`,
  ).run(row);
}

export function setSessionAccrued(db: Db, playerId: string, accrued: number): void {
  db.prepare('UPDATE mining_sessions SET accrued = ? WHERE player_id = ?').run(accrued, playerId);
}

export function deleteSession(db: Db, playerId: string): void {
  db.prepare('DELETE FROM mining_sessions WHERE player_id = ?').run(playerId);
}

export function listSessions(db: Db): MiningSessionRow[] {
  return db.prepare('SELECT * FROM mining_sessions').all() as MiningSessionRow[];
}

export function listSessionsAtNode(db: Db, locationId: string, itemId: string): MiningSessionRow[] {
  return db.prepare('SELECT * FROM mining_sessions WHERE location_id = ? AND item_id = ?').all(locationId, itemId) as MiningSessionRow[];
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/miningSessions.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/miningSessions.ts src/db/repositories/miningSessions.test.ts
git commit -m "feat: add mining sessions repository"
```

---

### Task 4: The extraction engine — `settleNode`

**Files:**
- Create: `src/world/mining.ts` (`settleNode` + a private biome lookup this task; later tasks append)
- Test: `src/world/miningSettle.test.ts`

**Interfaces:**
- Consumes: `getLocation` (locations); `getBiomeResource` (biomeResources); `getNode`/`upsertNode` (resourceNodes); `listSessionsAtNode`/`setSessionAccrued` (miningSessions).
- Produces: `settleNode(db, locationId, itemId, now): void`; `biomeResourceFor(db, locationId, itemId): BiomeResourceRow | undefined`.

- [ ] **Step 1: Write the failing test** in `src/world/miningSettle.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode, upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import type { MiningSessionRow } from '../types.js';
import { settleNode } from './mining.js';

const MIN = 60000; // ms per minute

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  // regen 1/min, extraction 10/min, cap 100
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  return db;
}
function sess(playerId: string): MiningSessionRow {
  return { player_id: playerId, location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('settleNode', () => {
  it('regenerates while idle and caps at max', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 50, 0);
    settleNode(db, 'loc1', 'wood', 10 * MIN);   // +10
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(60);
    upsertNode(db, 'loc1', 'wood', 95, 0);
    settleNode(db, 'loc1', 'wood', 10 * MIN);   // 95+10 capped to 100
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(100);
  });
  it('extracts for a single miner', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // extract 10
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(90);
    expect(getSession(db, 'a')?.accrued).toBe(10);
  });
  it('splits 50/50 between two miners over the same window', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));
    insertSession(db, sess('b'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // extract 10, split 2
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(90);
    expect(getSession(db, 'a')?.accrued).toBe(5);
    expect(getSession(db, 'b')?.accrued).toBe(5);
  });
  it('gives staggered miners time-proportional shares', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('a'));               // A starts at t=0
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // [0,1] N=1: A +10
    insertSession(db, sess('b'));               // B joins at t=1
    settleNode(db, 'loc1', 'wood', 2 * MIN);    // [1,2] N=2: each +5
    expect(getSession(db, 'a')?.accrued).toBe(15);
    expect(getSession(db, 'b')?.accrued).toBe(5);
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(80);
  });
  it('never goes negative when the pool empties', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 5, 0);
    insertSession(db, sess('a'));
    settleNode(db, 'loc1', 'wood', 1 * MIN);    // wants 10, only 5
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(0);
    expect(getSession(db, 'a')?.accrued).toBe(5);
    settleNode(db, 'loc1', 'wood', 2 * MIN);    // empty: no change
    expect(getNode(db, 'loc1', 'wood')?.amount).toBe(0);
    expect(getSession(db, 'a')?.accrued).toBe(5);
  });
  it('no-ops when no node exists', () => {
    const db = world();
    settleNode(db, 'loc1', 'wood', 5 * MIN);
    expect(getNode(db, 'loc1', 'wood')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/miningSettle.test.ts`
Expected: FAIL — cannot find module `./mining.js`.

- [ ] **Step 3: Implement `src/world/mining.ts`** (settle core)

```ts
import { getLocation } from '../db/repositories/locations.js';
import { getBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode, upsertNode } from '../db/repositories/resourceNodes.js';
import { listSessionsAtNode, setSessionAccrued } from '../db/repositories/miningSessions.js';
import type { BiomeResourceRow, Db } from '../types.js';

const MS_PER_MIN = 60000;

export function biomeResourceFor(db: Db, locationId: string, itemId: string): BiomeResourceRow | undefined {
  const loc = getLocation(db, locationId);
  if (!loc || !loc.biome) return undefined;
  return getBiomeResource(db, loc.biome, itemId);
}

export function settleNode(db: Db, locationId: string, itemId: string, now: number): void {
  const node = getNode(db, locationId, itemId);
  if (!node) return;
  const res = biomeResourceFor(db, locationId, itemId);
  if (!res) return;
  const dtMin = (now - node.last_update_at) / MS_PER_MIN;
  if (dtMin <= 0) return;

  const sessions = listSessionsAtNode(db, locationId, itemId);
  let amount = node.amount;
  if (sessions.length === 0) {
    amount = Math.min(res.max_amount, amount + res.regen_rate * dtMin);
  } else {
    const extracted = Math.min(amount, res.extraction_rate * dtMin);
    amount -= extracted;
    const share = extracted / sessions.length;
    for (const s of sessions) setSessionAccrued(db, s.player_id, s.accrued + share);
  }
  upsertNode(db, locationId, itemId, amount, now);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/miningSettle.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/mining.ts src/world/miningSettle.test.ts
git commit -m "feat: add settle-on-event extraction engine"
```

---

### Task 5: `startSession` (validation + lazy node + insert)

**Files:**
- Modify: `src/world/mining.ts` (append)
- Test: `src/world/miningStart.test.ts`

**Interfaces:**
- Consumes: `getPlayer` (players); `listBiomeResources` (biomeResources); `getSession`/`insertSession` (miningSessions); `getNode`/`upsertNode`; `settleNode`/`biomeResourceFor` (Task 4).
- Produces: `availableResources(db, locationId, method): BiomeResourceRow[]`; `startSession(db, userId, method, itemId, now): { ok: boolean; reason?: string; endsAt?: number }`.

- [ ] **Step 1: Write the failing test** in `src/world/miningStart.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode } from '../db/repositories/resourceNodes.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { availableResources, startSession } from './mining.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  setBiomeResource(db, { biome: 'forest', item_id: 'flint', method: 'mine', max_amount: 30, regen_rate: 0.5, extraction_rate: 3, session_seconds: 300 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('availableResources', () => {
  it('returns only resources matching the method at the location biome', () => {
    const db = world();
    expect(availableResources(db, 'loc1', 'gather').map((r) => r.item_id)).toEqual(['wood']);
    expect(availableResources(db, 'loc1', 'mine').map((r) => r.item_id)).toEqual(['flint']);
  });
});

describe('startSession', () => {
  it('starts a session, lazily creating the node at max', () => {
    const db = world();
    const r = startSession(db, 'u1', 'gather', 'wood', 1000);
    expect(r.ok).toBe(true);
    expect(r.endsAt).toBe(1000 + 600 * 1000);
    expect(getSession(db, 'u1')).toMatchObject({ item_id: 'wood', accrued: 0 });
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ amount: 100, last_update_at: 1000 });
  });
  it('rejects when the method has no resource here', () => {
    const db = world();
    expect(startSession(db, 'u1', 'mine', 'wood', 1000).ok).toBe(false); // wood is gather-only
  });
  it('rejects when already harvesting', () => {
    const db = world();
    startSession(db, 'u1', 'gather', 'wood', 1000);
    expect(startSession(db, 'u1', 'gather', 'wood', 2000).ok).toBe(false);
  });
  it('rejects when in transit (no current location)', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(startSession(db, 'u1', 'gather', 'wood', 1000).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/miningStart.test.ts`
Expected: FAIL — `availableResources`/`startSession` not exported.

- [ ] **Step 3: Append to `src/world/mining.ts`**

Add to the existing import block (merge — `getNode`/`upsertNode` are already imported from resourceNodes; add `getSession, insertSession`; add `getPlayer`; add `listBiomeResources`):
```ts
import { getPlayer } from '../db/repositories/players.js';
import { listBiomeResources } from '../db/repositories/biomeResources.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
```
Append:
```ts
export function availableResources(db: Db, locationId: string, method: string): BiomeResourceRow[] {
  const loc = getLocation(db, locationId);
  if (!loc || !loc.biome) return [];
  return listBiomeResources(db, loc.biome).filter((r) => r.method === method);
}

export function startSession(
  db: Db,
  userId: string,
  method: string,
  itemId: string,
  now: number,
): { ok: boolean; reason?: string; endsAt?: number } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return { ok: false, reason: 'Register a character first.' };
  if (!player.current_location_id) return { ok: false, reason: 'You can’t harvest while travelling.' };
  if (getSession(db, userId)) return { ok: false, reason: 'You are already harvesting — finish first.' };

  const loc = player.current_location_id;
  const res = biomeResourceFor(db, loc, itemId);
  if (!res || res.method !== method) return { ok: false, reason: `There’s nothing to ${method} here.` };

  const endsAt = now + res.session_seconds * 1000;
  db.transaction(() => {
    if (!getNode(db, loc, itemId)) upsertNode(db, loc, itemId, res.max_amount, now);
    settleNode(db, loc, itemId, now); // settle existing miners before this one joins
    insertSession(db, { player_id: userId, location_id: loc, item_id: itemId, method, started_at: now, ends_at: endsAt, accrued: 0 });
  })();
  return { ok: true, endsAt };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/miningStart.test.ts src/world/miningSettle.test.ts`
Expected: PASS (start 6 + settle 6).

- [ ] **Step 5: Commit**

```bash
git add src/world/mining.ts src/world/miningStart.test.ts
git commit -m "feat: add startSession with validation and lazy node creation"
```

---

### Task 6: `completeSession` / `cancelSession` (settle, deposit, delete)

**Files:**
- Modify: `src/world/mining.ts` (append)
- Test: `src/world/miningFinish.test.ts`

**Interfaces:**
- Consumes: `conditionFor` (weatherEffects); `giveItem` (inventory); `getSession`/`deleteSession`; `settleNode`.
- Produces: `completeSession(db, userId, now): HarvestResult | null` and `cancelSession(db, userId, now): HarvestResult | null`, where `HarvestResult = { playerId: string; itemId: string; method: string; locationId: string; deposited: number }`.

- [ ] **Step 1: Write the failing test** in `src/world/miningFinish.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import type { MiningSessionRow } from '../types.js';
import { cancelSession, completeSession } from './mining.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function sess(): MiningSessionRow {
  return { player_id: 'u1', location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('completeSession / cancelSession', () => {
  it('settles, deposits floor(accrued), and removes the session', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN);  // extract 10, alone
    expect(r).toMatchObject({ playerId: 'u1', itemId: 'wood', locationId: 'loc1', deposited: 10 });
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(10);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('applies weather loot_modifier and floors', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈️', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 0.5, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'loc1', 'storm', 0);
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN);  // accrued 10 × 0.5 = 5
    expect(r?.deposited).toBe(5);
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(5);
  });
  it('cancel deposits the partial accrual', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = cancelSession(db, 'u1', 30000);       // 0.5 min × 10 = 5
    expect(r?.deposited).toBe(5);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('deposits nothing when the floored haul is zero', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1000);       // ~0.167 → floor 0
    expect(r?.deposited).toBe(0);
    expect(getStack(db, 'player', 'u1', 'wood')).toBeUndefined();
  });
  it('returns null when the player has no session', () => {
    const db = world();
    expect(completeSession(db, 'u1', 1000)).toBeNull();
    expect(cancelSession(db, 'u1', 1000)).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/miningFinish.test.ts`
Expected: FAIL — `completeSession`/`cancelSession` not exported.

- [ ] **Step 3: Append to `src/world/mining.ts`**

Add to the import block (merge): `deleteSession` from miningSessions; `conditionFor` from weatherEffects; `giveItem` from inventory:
```ts
import { conditionFor } from './weatherEffects.js';
import { giveItem } from './inventory.js';
```
(and add `deleteSession` to the existing `miningSessions.js` import).
Append:
```ts
export interface HarvestResult {
  playerId: string;
  itemId: string;
  method: string;
  locationId: string;
  deposited: number;
}

function settleAndDeposit(db: Db, userId: string, now: number): HarvestResult | null {
  const s = getSession(db, userId);
  if (!s) return null;
  let deposited = 0;
  db.transaction(() => {
    settleNode(db, s.location_id, s.item_id, now);
    const settled = getSession(db, userId);
    const accrued = settled ? settled.accrued : 0;
    const mod = conditionFor(db, s.location_id)?.loot_modifier ?? 1.0;
    deposited = Math.floor(accrued * mod);
    if (deposited > 0) giveItem(db, { type: 'player', id: userId }, s.item_id, deposited, now);
    deleteSession(db, userId);
  })();
  return { playerId: userId, itemId: s.item_id, method: s.method, locationId: s.location_id, deposited };
}

export function completeSession(db: Db, userId: string, now: number): HarvestResult | null {
  return settleAndDeposit(db, userId, now);
}

export function cancelSession(db: Db, userId: string, now: number): HarvestResult | null {
  return settleAndDeposit(db, userId, now);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/miningFinish.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/mining.ts src/world/miningFinish.test.ts
git commit -m "feat: add complete/cancel session with weather-scaled deposit"
```

---

### Task 7: Tick + reconcile (deps-driven completion sweep)

**Files:**
- Modify: `src/world/mining.ts` (append)
- Test: `src/world/miningTick.test.ts`

**Interfaces:**
- Consumes: `MiningDeps` (types); `listSessions` (miningSessions); `getItemDef` (itemDefs); `completeSession` (Task 6).
- Produces: `tickMining(deps: MiningDeps): Promise<void>`; `reconcileMining(deps: MiningDeps): Promise<void>`.

- [ ] **Step 1: Write the failing test** in `src/world/miningTick.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import type { MiningDeps, MiningSessionRow } from '../types.js';
import { reconcileMining, tickMining } from './mining.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Q', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function sess(playerId: string, endsAt: number): MiningSessionRow {
  return { player_id: playerId, location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: endsAt, accrued: 0 };
}
function stubDeps(db: Database.Database, now: number) {
  const announces: { channelId: string; message: string }[] = [];
  const deps: MiningDeps = { db, now: () => now, announce: async (channelId, message) => { announces.push({ channelId, message }); } };
  return { deps, announces };
}

describe('tickMining', () => {
  it('completes only sessions past ends_at and announces them', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1 * MIN));      // due at t=1min
    insertSession(db, sess('u2', 10 * MIN));     // not due yet
    const { deps, announces } = stubDeps(db, 2 * MIN);
    await tickMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();        // completed
    expect((getStack(db, 'player', 'u1', 'wood')?.quantity ?? 0)).toBeGreaterThan(0);
    expect(getSession(db, 'u2')).toMatchObject({ player_id: 'u2' }); // still active
    expect(announces.some((a) => a.channelId === 'loc1')).toBe(true);
  });
  it('does not announce a zero-yield completion', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1000));         // due, but accrual floors to 0
    const { deps, announces } = stubDeps(db, 2000);
    await tickMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();
    expect(announces).toHaveLength(0);
  });
});

describe('reconcileMining', () => {
  it('finishes overdue sessions on startup', async () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess('u1', 1 * MIN));
    const { deps } = stubDeps(db, 5 * MIN);
    await reconcileMining(deps);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/miningTick.test.ts`
Expected: FAIL — `tickMining`/`reconcileMining` not exported.

- [ ] **Step 3: Append to `src/world/mining.ts`**

Add to the import block (merge): `listSessions` from miningSessions; `getItemDef` from itemDefs; `MiningDeps` to the `../types.js` type import:
```ts
import { getItemDef } from '../db/repositories/itemDefs.js';
```
(add `listSessions` to the existing miningSessions import; add `MiningDeps` to the existing `import type { ... } from '../types.js'`).
Append:
```ts
export async function tickMining(deps: MiningDeps): Promise<void> {
  const now = deps.now();
  for (const s of listSessions(deps.db)) {
    if (now < s.ends_at) continue;
    try {
      const r = completeSession(deps.db, s.player_id, now);
      if (r && r.deposited > 0) {
        const name = getItemDef(deps.db, r.itemId)?.name ?? r.itemId;
        const verb = r.method === 'mine' ? 'mining' : 'gathering';
        await deps.announce(r.locationId, `<@${r.playerId}> finishes ${verb} and collects ${r.deposited} ${name}.`);
      }
    } catch (error) {
      console.error(`mining tick failed for ${s.player_id}:`, error);
    }
  }
}

export async function reconcileMining(deps: MiningDeps): Promise<void> {
  await tickMining(deps);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/miningTick.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/mining.ts src/world/miningTick.test.ts
git commit -m "feat: add mining tick and startup reconcile sweep"
```

---

### Task 8: `MiningDeps` builder + `ready` wiring

**Files:**
- Create: `src/discord/miningDeps.ts`
- Modify: `src/events/ready.ts`

**Interfaces:**
- Consumes: `MiningDeps` (types); `reconcileMining`/`tickMining` (mining); `getConfig` (config); discord.js `Client`.
- Produces: `buildMiningDeps(client, db): MiningDeps`.

- [ ] **Step 1: Implement `src/discord/miningDeps.ts`**

(Adapter mirroring `src/discord/transitDeps.ts` — verify that file's `announce` pattern and copy it.)
```ts
import type { Client } from 'discord.js';
import type { Db, MiningDeps } from '../types.js';

export function buildMiningDeps(client: Client, db: Db): MiningDeps {
  return {
    db,
    now: () => Date.now(),
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await channel.send(message).catch(() => {});
      }
    },
  };
}
```

- [ ] **Step 2: Wire into `src/events/ready.ts`**

Read `src/events/ready.ts` first; add alongside the transit wiring (matching its style), after the existing `reconcileTransit`/`tickTransit` block:
```ts
import { buildMiningDeps } from '../discord/miningDeps.js';
import { reconcileMining, tickMining } from '../world/mining.js';
```
```ts
    const miningDeps = buildMiningDeps(client, db);
    await reconcileMining(miningDeps);
    const miningTickSec = Number(getConfig(db, 'mining_tick_seconds') ?? 15);
    setInterval(() => { void tickMining(miningDeps); }, miningTickSec * 1000);
```
(`getConfig` is already imported in ready.ts; if not, add `import { getConfig } from '../db/repositories/config.js';`.)

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/discord/miningDeps.ts src/events/ready.ts
git commit -m "feat: wire mining reconcile + tick on startup"
```

---

### Task 9: `/mine` and `/gather` commands

**Files:**
- Create: `src/discord/harvestFlow.ts`, `src/commands/mine.ts`, `src/commands/gather.ts`

**Interfaces:**
- Consumes: `getDb` (connection); `getPlayer` (players); `availableResources`/`startSession`/`getSession`/`biomeResourceFor` (mining); `getItemDef` (itemDefs); `Command` (types); discord.js components.
- Produces: `runHarvest(interaction, method): Promise<void>`; default-exported `Command` for `/mine` and `/gather`.

- [ ] **Step 1: Implement `src/discord/harvestFlow.ts`**

(Shared flow for both commands — lives in `discord/` (NOT `commands/`, whose files must default-export a `Command`). Match the select-menu/collector pattern in `src/commands/drop.ts`: `collector.stop('done')` synchronously on collect, ephemeral replies, `end`-timeout handling. Read `drop.ts` first and mirror it.)
```ts
import { ActionRowBuilder, ComponentType, StringSelectMenuBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { availableResources, startSession, biomeResourceFor } from '../world/mining.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getPlayer } from '../db/repositories/players.js';

function etaText(endsAt: number): string {
  const mins = Math.max(1, Math.round((endsAt - Date.now()) / 60000));
  return `~${mins} min`;
}

function begin(db: ReturnType<typeof getDb>, userId: string, method: string, itemId: string): string {
  const result = startSession(db, userId, method, itemId, Date.now());
  if (!result.ok) return result.reason ?? 'Cannot start.';
  const name = getItemDef(db, itemId)?.name ?? itemId;
  const verb = method === 'mine' ? 'Mining' : 'Gathering';
  return `${verb} ${name} — ready in ${etaText(result.endsAt!)}. You'll collect your share when it finishes.`;
}

export async function runHarvest(interaction: ChatInputCommandInteraction, method: string): Promise<void> {
  const db = getDb();
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.reply({ content: 'You must be at a location to do that.', ephemeral: true });
    return;
  }
  const existing = getSession(db, userId);
  if (existing) {
    const name = getItemDef(db, existing.item_id)?.name ?? existing.item_id;
    await interaction.reply({ content: `You're already harvesting ${name} — ready in ${etaText(existing.ends_at)}.`, ephemeral: true });
    return;
  }
  const options = availableResources(db, player.current_location_id, method).filter((r) => biomeResourceFor(db, player.current_location_id!, r.item_id));
  if (options.length === 0) {
    await interaction.reply({ content: `There's nothing to ${method} here.`, ephemeral: true });
    return;
  }
  if (options.length === 1) {
    await interaction.reply({ content: begin(db, userId, method, options[0].item_id), ephemeral: true });
    return;
  }
  const select = new StringSelectMenuBuilder().setCustomId('harvest:item').setPlaceholder(`What to ${method}?`)
    .addOptions(options.slice(0, 25).map((r) => ({ label: getItemDef(db, r.item_id)?.name ?? r.item_id, value: r.item_id })));
  await interaction.reply({ content: `Choose what to ${method}:`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
  const reply = await interaction.fetchReply();
  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
  collector.on('collect', async (i) => {
    collector.stop('done');
    await i.deferUpdate();
    await interaction.editReply({ content: begin(db, userId, method, i.values[0]), components: [] });
  });
  collector.on('end', async (_c, reason) => {
    if (reason !== 'done') await interaction.editReply({ content: 'Cancelled (timed out).', components: [] }).catch(() => {});
  });
}
```

- [ ] **Step 2: Implement `src/commands/mine.ts` and `src/commands/gather.ts`**

`src/commands/mine.ts`:
```ts
import { SlashCommandBuilder } from 'discord.js';
import { runHarvest } from '../discord/harvestFlow.js';
import type { Command } from '../types.js';

const mine: Command = {
  data: new SlashCommandBuilder().setName('mine').setDescription('Start mining the resources at your location.'),
  async execute(interaction) {
    await runHarvest(interaction, 'mine');
  },
};
export default mine;
```
`src/commands/gather.ts`:
```ts
import { SlashCommandBuilder } from 'discord.js';
import { runHarvest } from '../discord/harvestFlow.js';
import type { Command } from '../types.js';

const gather: Command = {
  data: new SlashCommandBuilder().setName('gather').setDescription('Start gathering the resources at your location.'),
  async execute(interaction) {
    await runHarvest(interaction, 'gather');
  },
};
export default gather;
```

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (If `interaction` type from the `Command.execute` signature differs, match the type used by `src/commands/drop.ts` for `runHarvest`'s parameter.)

- [ ] **Step 4: Commit**

```bash
git add src/discord/harvestFlow.ts src/commands/mine.ts src/commands/gather.ts
git commit -m "feat: add /mine and /gather commands"
```

---

### Task 10: Cancel-on-move + leave cleanup

**Files:**
- Modify: `src/commands/move.ts`, `src/events/guildMemberRemove.ts`

**Interfaces:**
- Consumes: `cancelSession` (mining); `deleteSession` (miningSessions); `getDb`.

- [ ] **Step 1: Add the cancel pre-step in `src/commands/move.ts`**

Read `src/commands/move.ts` first. At the point where a confirmed move/transit actually begins (after the player and destination are resolved, immediately before `beginTransit`/the transit board call), end any active harvest so leaving deposits the partial haul:
```ts
import { cancelSession } from '../world/mining.js';
```
```ts
    // End any active harvest before departing (deposits the partial haul).
    const harvested = cancelSession(db, interaction.user.id, Date.now());
```
If the move command surfaces a result message to the user, append (only when something was collected):
```ts
    const harvestNote = harvested && harvested.deposited > 0 ? ` You stop harvesting and pocket ${harvested.deposited}.` : '';
```
and include `harvestNote` in the departure reply text. If threading the note is awkward, calling `cancelSession` for its side effect alone is sufficient — the deposit and session removal are what matter.

- [ ] **Step 2: Add session cleanup in `src/events/guildMemberRemove.ts`**

Read the file; alongside the existing transit cleanup (`deleteTransit`), delete any mining session for the departing member:
```ts
import { deleteSession } from '../db/repositories/miningSessions.js';
```
```ts
    deleteSession(db, member.id);
```
(Place it with the other DB cleanup that always runs; no deposit — the player has left the server.)

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/commands/move.ts src/events/guildMemberRemove.ts
git commit -m "feat: end harvest session on move and on server leave"
```

---

### Task 11: GM resource/node tooling + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `setBiomeResource`/`removeBiomeResource`/`listBiomeResources` (biomeResources); `upsertNode` (resourceNodes); `getItemDef` (itemDefs).

- [ ] **Step 1: Add the builder groups in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first to match the existing group/dispatch/reply style (single `message` variable replied once; `isGm` gate at top). Add a `resource` group and a `node` group to the builder:
```ts
    .addSubcommandGroup((g) =>
      g.setName('resource').setDescription('Biome resource templates')
        .addSubcommand((s) => s.setName('set').setDescription('Define/update a biome resource')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addStringOption((o) => o.setName('method').setDescription('mine or gather').setRequired(true)
            .addChoices({ name: 'mine', value: 'mine' }, { name: 'gather', value: 'gather' }))
          .addNumberOption((o) => o.setName('max').setDescription('Pool capacity').setRequired(true))
          .addNumberOption((o) => o.setName('regen').setDescription('Regen per minute (idle)').setRequired(true))
          .addNumberOption((o) => o.setName('extraction').setDescription('Extraction per minute (mined)').setRequired(true))
          .addIntegerOption((o) => o.setName('duration').setDescription('Session seconds').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a biome resource')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List biome resources')
          .addStringOption((o) => o.setName('biome').setDescription('Filter by biome'))))
    .addSubcommandGroup((g) =>
      g.setName('node').setDescription('Resource node pools')
        .addSubcommand((s) => s.setName('set').setDescription('Override a location pool')
          .addChannelOption((o) => o.setName('location').setDescription('Location channel').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addNumberOption((o) => o.setName('amount').setDescription('Current amount').setRequired(true))))
```

- [ ] **Step 2: Add the dispatch branches in `src/commands/gm.ts`**

Add imports (merge into existing lines where the path already exists):
```ts
import { listBiomeResources, removeBiomeResource, setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
```
(`getItemDef` from `../db/repositories/itemDefs.js` — add if not already imported.)
Add branches alongside the other `else if (group === ...)` blocks, following the file's `message = '...'` pattern. `Date.now()` is the node's `last_update_at`:
```ts
    } else if (group === 'resource') {
      if (sub === 'set') {
        const itemId = interaction.options.getString('item', true);
        if (!getItemDef(db, itemId)) {
          message = `No such item "${itemId}". Define it with /gm item define first.`;
        } else {
          setBiomeResource(db, {
            biome: interaction.options.getString('biome', true),
            item_id: itemId,
            method: interaction.options.getString('method', true),
            max_amount: interaction.options.getNumber('max', true),
            regen_rate: interaction.options.getNumber('regen', true),
            extraction_rate: interaction.options.getNumber('extraction', true),
            session_seconds: interaction.options.getInteger('duration', true),
          });
          message = 'Resource set.';
        }
      } else if (sub === 'remove') {
        removeBiomeResource(db, interaction.options.getString('biome', true), interaction.options.getString('item', true));
        message = 'Resource removed.';
      } else {
        const biome = interaction.options.getString('biome') ?? undefined;
        const rows = listBiomeResources(db, biome);
        message = rows.length
          ? rows.map((r) => `${r.biome}/${r.item_id} — ${r.method} (max ${r.max_amount}, regen ${r.regen_rate}/m, extract ${r.extraction_rate}/m, ${r.session_seconds}s)`).join('\n')
          : 'No resources defined.';
      }
    } else if (group === 'node') {
      upsertNode(db, interaction.options.getChannel('location', true).id, interaction.options.getString('item', true), interaction.options.getNumber('amount', true), Date.now());
      message = 'Node pool set.';
    }
```

- [ ] **Step 3: Update `README.md`** — add a "Resource Gathering (Phase 3B)" section consistent with the existing per-phase sections:

```markdown
### Resource Gathering (Phase 3B)

Locations yield materials based on their **biome**. Use `/mine` or `/gather` to start a
timed harvest at your current location — it runs on its own and deposits your haul when it
finishes, so you don't have to sit and repeat it. If several players work the same spot,
the resource is **split by how long each of you mines**. Bad weather means a smaller haul.
Moving away ends your session early but you keep what you'd collected so far.

**GM setup:** `/gm resource set biome:<b> item:<id> method:<mine|gather> max:<n> regen:<n>
extraction:<n> duration:<seconds>` (item must already exist via `/gm item define`),
`/gm resource list [biome]`, `/gm resource remove biome:<b> item:<id>`, and
`/gm node set location:<chan> item:<id> amount:<n>` to override a pool. Tune the completion
sweep with the `mining_tick_seconds` config (default 15).
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm resource and /gm node tooling, document gathering"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/mine`, `/gather`, and the new `/gm
resource` / `/gm node` subcommands with Discord.

## Phase 3B acceptance

- A GM can define per-biome resources and override node pools; `/gm resource list` shows them.
- `/mine` and `/gather` start fixed-duration sessions (select menu when a biome has several
  matching resources); they auto-complete and deposit, announcing the haul in the location.
- Concurrent miners on one node split yield proportional to their mining time (settle-on-event).
- Nodes deplete and regenerate (idle) lazily; pools never go negative.
- Weather `loot_modifier` scales the deposited haul; moving ends a session early with a
  partial deposit; leaving the server clears the session.
- Sessions survive restart (reconcile finishes overdue; the tick finishes the rest).
- All engine logic is deterministic and unit-tested against in-memory SQLite; commands and
  GM tooling are thin adapters.
```
