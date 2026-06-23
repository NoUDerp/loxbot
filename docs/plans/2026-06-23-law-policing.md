# Phase 4B — Law & Policing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A temporary "wanted" status — triggered by caught theft and player accusation — that is visible (native Discord role + `/wanted`), restricts the criminal (no scheduled boarding; shops refuse), and can be ended by expiry, lawful apprehension (`killPlayer`), or paying a split fine.

**Architecture:** A `wanted` repo + pure `world/law.ts` (no discord.js, `now` injected) reusing `killPlayer` (4A-1), the 3E balance, and the `theft_log` steal path. Mechanics read wanted **lazily** (`isWanted` ⟺ `wanted_until > now`); the native Discord member role (the bot's first member-role management) is mirrored via a startup reconcile + interval sweep. Restrictions are enforced at existing call sites (`boardFlight`, market `buy`/`sell`) — `canBoardTransit` is deliberately left untouched so `/charter` stays exempt.

**Tech Stack:** TypeScript (ESM/NodeNext, strict), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- **ESM + NodeNext:** every relative import MUST include the `.js` extension (e.g. `import { isWanted } from '../world/law.js'`).
- **Pure core:** `src/world/*` and `src/db/*` never import discord.js; inject time as `now: number`. No `Date.now()`/`Math.random()` in pure modules.
- **Atomicity:** multi-write operations run inside `db.transaction(fn)()`.
- **Restart-safety:** DB is the source of truth; no per-player timers — mechanics read `isWanted` lazily; only the visual Discord role uses reconcile + interval sweep.
- **TDD:** RED → GREEN per task; one commit per task; tests use in-memory SQLite (`:memory:`).
- **Discord 25-option cap:** `/gm` sits at 22 top-level options after 4A-2. All new GM controls go under the **existing** `/gm config` and `/gm player` groups — add **no** new top-level `/gm` option.
- **Charter exemption:** the no-boarding restriction applies ONLY to scheduled flights (`boardFlight`), NEVER to `/charter` / `canBoardTransit`.
- Commit message trailer: `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

### Task 1: `wanted` + `accusations` schema, types, and repository

**Files:**
- Modify: `src/db/schema.ts` (append two `CREATE TABLE IF NOT EXISTS`)
- Modify: `src/types.ts` (add `WantedRow`)
- Create: `src/db/repositories/wanted.ts`
- Test: `src/db/repositories/wanted.test.ts`

**Interfaces:**
- Consumes: `Db` from `../../types.js`.
- Produces:
  - `WantedRow { user_id: string; crime: string; finable: 0 | 1; fine: number; victim_id: string | null; wanted_until: number; since: number }`
  - `getWanted(db, userId): WantedRow | undefined`
  - `upsertWanted(db, row: WantedRow): void`
  - `deleteWanted(db, userId): void`
  - `listWanted(db, now): WantedRow[]` (active only, `wanted_until > now`, ORDER BY since)
  - `listExpiredWanted(db, now): WantedRow[]` (`wanted_until <= now`)
  - `recordAccusation(db, accuserId, targetId, at): void`
  - `lastAccusedAt(db, accuserId): number | undefined`

- [ ] **Step 1: Write the failing test**

```ts
// src/db/repositories/wanted.test.ts
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach } from 'vitest';
import { SCHEMA } from './../schema.js';
import type { Db, WantedRow } from '../../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listWanted, listExpiredWanted,
  recordAccusation, lastAccusedAt,
} from './wanted.js';

function mkDb(): Db { const db = new Database(':memory:'); db.exec(SCHEMA); return db as unknown as Db; }
const row = (over: Partial<WantedRow> = {}): WantedRow => ({
  user_id: 'u1', crime: 'theft', finable: 1, fine: 100, victim_id: 'v1',
  wanted_until: 5000, since: 1000, ...over,
});

describe('wanted repo', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('upserts and reads back, overwriting by user_id', () => {
    upsertWanted(db, row());
    expect(getWanted(db, 'u1')?.fine).toBe(100);
    upsertWanted(db, row({ crime: 'accusation', fine: 50, victim_id: null, wanted_until: 9000 }));
    const w = getWanted(db, 'u1')!;
    expect(w.crime).toBe('accusation');
    expect(w.fine).toBe(50);
    expect(w.victim_id).toBeNull();
    expect(w.wanted_until).toBe(9000);
  });

  it('lists active vs expired relative to now and deletes', () => {
    upsertWanted(db, row({ user_id: 'a', wanted_until: 5000 }));
    upsertWanted(db, row({ user_id: 'b', wanted_until: 2000 }));
    expect(listWanted(db, 3000).map((w) => w.user_id)).toEqual(['a']);
    expect(listExpiredWanted(db, 3000).map((w) => w.user_id)).toEqual(['b']);
    deleteWanted(db, 'a');
    expect(getWanted(db, 'a')).toBeUndefined();
  });

  it('tracks the most recent accusation per accuser', () => {
    expect(lastAccusedAt(db, 'acc')).toBeUndefined();
    recordAccusation(db, 'acc', 't1', 1000);
    recordAccusation(db, 'acc', 't2', 4000);
    expect(lastAccusedAt(db, 'acc')).toBe(4000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/wanted.test.ts`
Expected: FAIL (cannot find `./wanted.js`).

- [ ] **Step 3: Add the schema tables**

Append to the `SCHEMA` string in `src/db/schema.ts` (match the existing `CREATE TABLE IF NOT EXISTS` style):

```sql
CREATE TABLE IF NOT EXISTS wanted (
  user_id TEXT PRIMARY KEY,
  crime TEXT NOT NULL,
  finable INTEGER NOT NULL,
  fine INTEGER NOT NULL,
  victim_id TEXT,
  wanted_until INTEGER NOT NULL,
  since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accusations (
  accuser_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
```

- [ ] **Step 4: Add the `WantedRow` type**

In `src/types.ts`, alongside the other row interfaces:

```ts
export interface WantedRow {
  user_id: string;
  crime: string;
  finable: 0 | 1;
  fine: number;
  victim_id: string | null;
  wanted_until: number;
  since: number;
}
```

- [ ] **Step 5: Write the repository**

```ts
// src/db/repositories/wanted.ts
import type { Db, WantedRow } from '../../types.js';

export function getWanted(db: Db, userId: string): WantedRow | undefined {
  return db.prepare('SELECT * FROM wanted WHERE user_id = ?').get(userId) as WantedRow | undefined;
}

export function upsertWanted(db: Db, row: WantedRow): void {
  db.prepare(
    `INSERT INTO wanted (user_id, crime, finable, fine, victim_id, wanted_until, since)
     VALUES (@user_id, @crime, @finable, @fine, @victim_id, @wanted_until, @since)
     ON CONFLICT(user_id) DO UPDATE SET
       crime = excluded.crime, finable = excluded.finable, fine = excluded.fine,
       victim_id = excluded.victim_id, wanted_until = excluded.wanted_until, since = excluded.since`,
  ).run(row);
}

export function deleteWanted(db: Db, userId: string): void {
  db.prepare('DELETE FROM wanted WHERE user_id = ?').run(userId);
}

export function listWanted(db: Db, now: number): WantedRow[] {
  return db.prepare('SELECT * FROM wanted WHERE wanted_until > ? ORDER BY since').all(now) as WantedRow[];
}

export function listExpiredWanted(db: Db, now: number): WantedRow[] {
  return db.prepare('SELECT * FROM wanted WHERE wanted_until <= ?').all(now) as WantedRow[];
}

export function recordAccusation(db: Db, accuserId: string, targetId: string, at: number): void {
  db.prepare('INSERT INTO accusations (accuser_id, target_id, at) VALUES (?, ?, ?)').run(accuserId, targetId, at);
}

export function lastAccusedAt(db: Db, accuserId: string): number | undefined {
  const r = db.prepare('SELECT MAX(at) AS last FROM accusations WHERE accuser_id = ?').get(accuserId) as { last: number | null };
  return r.last ?? undefined;
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/wanted.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/wanted.ts src/db/repositories/wanted.test.ts
git commit -m "feat(4B): wanted + accusations schema, types, repository"
```

---

### Task 2: Wanted config getters/setters

**Files:**
- Modify: `src/db/repositories/config.ts`
- Test: `src/db/repositories/config.test.ts` (add cases)

**Interfaces:**
- Consumes: existing `getConfig`/`setConfig`.
- Produces:
  - `getWantedRoleId(db): string | undefined` / `setWantedRoleId(db, id): void`
  - `getWantedDurationMs(db): number` (default `3600000`) / `setWantedDurationMs(db, value): void`
  - `getWantedFine(db): number` (default `100`) / `setWantedFine(db, value): void`
  - `getWantedRestitutionPct(db): number` (default `50`) / `setWantedRestitutionPct(db, value): void`

- [ ] **Step 1: Write the failing test** (append to `src/db/repositories/config.test.ts`)

```ts
import {
  getWantedRoleId, setWantedRoleId,
  getWantedDurationMs, setWantedDurationMs,
  getWantedFine, setWantedFine,
  getWantedRestitutionPct, setWantedRestitutionPct,
} from './config.js';

describe('wanted config', () => {
  it('returns documented defaults then round-trips', () => {
    const db = mkDb(); // reuse this file's existing in-memory db helper
    expect(getWantedRoleId(db)).toBeUndefined();
    expect(getWantedDurationMs(db)).toBe(3600000);
    expect(getWantedFine(db)).toBe(100);
    expect(getWantedRestitutionPct(db)).toBe(50);
    setWantedRoleId(db, 'role-9');
    setWantedDurationMs(db, 1800000);
    setWantedFine(db, 250);
    setWantedRestitutionPct(db, 70);
    expect(getWantedRoleId(db)).toBe('role-9');
    expect(getWantedDurationMs(db)).toBe(1800000);
    expect(getWantedFine(db)).toBe(250);
    expect(getWantedRestitutionPct(db)).toBe(70);
  });
});
```

> If `config.test.ts` has no shared `mkDb()` helper, mirror the in-memory DB setup already used by the other `describe` blocks in that file.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: FAIL (exports missing).

- [ ] **Step 3: Add the getters/setters** (append to `src/db/repositories/config.ts`, mirroring `getStealChance`/`getRespawnLocationId`)

```ts
export const getWantedRoleId = (db: Db) => getConfig(db, 'wanted_role_id');
export const setWantedRoleId = (db: Db, id: string) => setConfig(db, 'wanted_role_id', id);

export function getWantedDurationMs(db: Db): number {
  const v = getConfig(db, 'wanted_duration_ms');
  return v === undefined ? 3600000 : Number(v);
}
export function setWantedDurationMs(db: Db, value: number): void {
  setConfig(db, 'wanted_duration_ms', String(value));
}

export function getWantedFine(db: Db): number {
  const v = getConfig(db, 'wanted_fine');
  return v === undefined ? 100 : Number(v);
}
export function setWantedFine(db: Db, value: number): void {
  setConfig(db, 'wanted_fine', String(value));
}

export function getWantedRestitutionPct(db: Db): number {
  const v = getConfig(db, 'wanted_restitution_pct');
  return v === undefined ? 50 : Number(v);
}
export function setWantedRestitutionPct(db: Db, value: number): void {
  setConfig(db, 'wanted_restitution_pct', String(value));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts
git commit -m "feat(4B): wanted config keys (role, duration, fine, restitution pct)"
```

---

### Task 3: `world/law.ts` core — mark / status / clear / expiry sweep

**Files:**
- Create: `src/world/law.ts`
- Test: `src/world/law.test.ts`

**Interfaces:**
- Consumes: `getWanted`/`upsertWanted`/`deleteWanted`/`listExpiredWanted` (Task 1); `getWantedDurationMs` (Task 2); `Db`, `WantedRow`.
- Produces:
  - `ACCUSE_COOLDOWN_MS = 300_000` (exported const)
  - `isWanted(db, userId, now): boolean`
  - `getWantedStatus(db, userId, now): WantedRow | undefined`
  - `markWanted(db, { userId, crime, finable, fine, victimId }, now): void`
  - `clearWanted(db, userId): void`
  - `sweepExpiredWanted(db, now): string[]` (deletes expired rows, returns their user_ids)

- [ ] **Step 1: Write the failing test**

```ts
// src/world/law.test.ts
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach } from 'vitest';
import { SCHEMA } from '../db/schema.js';
import type { Db } from '../types.js';
import { getWanted } from '../db/repositories/wanted.js';
import { isWanted, getWantedStatus, markWanted, clearWanted, sweepExpiredWanted } from './law.js';

function mkDb(): Db { const db = new Database(':memory:'); db.exec(SCHEMA); return db as unknown as Db; }

describe('law core', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('marks a player wanted for the configured duration (default 1h)', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: 'v1' }, 1000);
    const w = getWanted(db, 'u1')!;
    expect(w.wanted_until).toBe(1000 + 3600000);
    expect(w.since).toBe(1000);
    expect(isWanted(db, 'u1', 2000)).toBe(true);
  });

  it('expires lazily without deletion', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const until = getWanted(db, 'u1')!.wanted_until;
    expect(isWanted(db, 'u1', until + 1)).toBe(false);
    expect(getWantedStatus(db, 'u1', until + 1)).toBeUndefined();
    expect(getWanted(db, 'u1')).toBeDefined(); // still physically present
  });

  it('a new crime overwrites and resets the timer', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: 'v1' }, 1000);
    markWanted(db, { userId: 'u1', crime: 'accusation', finable: 1, fine: 100, victimId: null }, 5000);
    const w = getWanted(db, 'u1')!;
    expect(w.crime).toBe('accusation');
    expect(w.wanted_until).toBe(5000 + 3600000);
  });

  it('clears and sweeps expired rows', () => {
    markWanted(db, { userId: 'a', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    clearWanted(db, 'a');
    expect(getWanted(db, 'a')).toBeUndefined();
    markWanted(db, { userId: 'b', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const swept = sweepExpiredWanted(db, 1000 + 3600000 + 1);
    expect(swept).toEqual(['b']);
    expect(getWanted(db, 'b')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/law.test.ts`
Expected: FAIL (cannot find `./law.js`).

- [ ] **Step 3: Write the core**

```ts
// src/world/law.ts
import type { Db, WantedRow } from '../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listExpiredWanted,
} from '../db/repositories/wanted.js';
import { getWantedDurationMs } from '../db/repositories/config.js';

export const ACCUSE_COOLDOWN_MS = 300_000; // 5 minutes

export function isWanted(db: Db, userId: string, now: number): boolean {
  const w = getWanted(db, userId);
  return !!w && w.wanted_until > now;
}

export function getWantedStatus(db: Db, userId: string, now: number): WantedRow | undefined {
  const w = getWanted(db, userId);
  return w && w.wanted_until > now ? w : undefined;
}

export function markWanted(
  db: Db,
  args: { userId: string; crime: string; finable: 0 | 1; fine: number; victimId: string | null },
  now: number,
): void {
  upsertWanted(db, {
    user_id: args.userId,
    crime: args.crime,
    finable: args.finable,
    fine: args.fine,
    victim_id: args.victimId,
    wanted_until: now + getWantedDurationMs(db),
    since: now,
  });
}

export function clearWanted(db: Db, userId: string): void {
  deleteWanted(db, userId);
}

export function sweepExpiredWanted(db: Db, now: number): string[] {
  const expired = listExpiredWanted(db, now).map((w) => w.user_id);
  for (const id of expired) deleteWanted(db, id);
  return expired;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/law.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/law.ts src/world/law.test.ts
git commit -m "feat(4B): law core — mark/status/clear/sweep wanted"
```

---

### Task 4: `accuse` (player-flagged crime)

**Files:**
- Modify: `src/world/law.ts`
- Test: `src/world/law.test.ts` (add `describe('accuse')`)

**Interfaces:**
- Consumes: `getPlayer` from `../db/repositories/players.js` (`PlayerRow` has `state: 'active'|'retired'`, `current_location_id: string|null`); `recordAccusation`/`lastAccusedAt` (Task 1); `getWantedFine` (Task 2); `markWanted`/`ACCUSE_COOLDOWN_MS` (Task 3).
- Produces: `accuse(db, accuserId, targetId, now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** (append to `src/world/law.test.ts`)

```ts
import { accuse, getWantedStatus } from './law.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';

function spawn(db: Db, id: string, loc: string | null) {
  createPlayer(db, { user_id: id, character_name: id, species: 's' });
  if (loc) setPlayerLocation(db, id, loc);
}

describe('accuse', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('flags a co-located target as wanted for accusation (no victim)', () => {
    spawn(db, 'acc', 'loc1'); spawn(db, 'tgt', 'loc1');
    expect(accuse(db, 'acc', 'tgt', 1000)).toEqual({ ok: true });
    const w = getWantedStatus(db, 'tgt', 2000)!;
    expect(w.crime).toBe('accusation');
    expect(w.victim_id).toBeNull();
    expect(w.finable).toBe(1);
  });

  it('rejects self, non-co-located, and cooldown', () => {
    spawn(db, 'acc', 'loc1'); spawn(db, 'tgt', 'loc1'); spawn(db, 'far', 'loc2');
    expect(accuse(db, 'acc', 'acc', 1000).ok).toBe(false);
    expect(accuse(db, 'acc', 'far', 1000).ok).toBe(false);
    expect(accuse(db, 'acc', 'tgt', 1000).ok).toBe(true);
    expect(accuse(db, 'acc', 'tgt', 1000 + 1000).ok).toBe(false); // within 5min cooldown
    expect(accuse(db, 'acc', 'tgt', 1000 + 300_000).ok).toBe(true); // cooldown elapsed
  });
});
```

> Confirm the exact `createPlayer` argument shape against `src/db/repositories/players.ts` and adjust the `spawn` helper to match (the test must compile against the real signature).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/law.test.ts`
Expected: FAIL (`accuse` not exported).

- [ ] **Step 3: Implement `accuse`** (append to `src/world/law.ts`; add `getPlayer` import, `getWantedFine` import, `recordAccusation`/`lastAccusedAt` to the wanted import)

```ts
import { getPlayer } from '../db/repositories/players.js';
// extend existing imports:
//   from '../db/repositories/wanted.js' add: recordAccusation, lastAccusedAt
//   from '../db/repositories/config.js' add: getWantedFine

export function accuse(db: Db, accuserId: string, targetId: string, now: number): { ok: boolean; reason?: string } {
  if (accuserId === targetId) return { ok: false, reason: 'You cannot accuse yourself.' };
  const accuser = getPlayer(db, accuserId);
  const target = getPlayer(db, targetId);
  if (!accuser || accuser.state !== 'active' || !accuser.current_location_id) {
    return { ok: false, reason: 'You must be present to accuse someone.' };
  }
  if (!target || target.state !== 'active' || !target.current_location_id) {
    return { ok: false, reason: 'There is no one here by that name.' };
  }
  if (accuser.current_location_id !== target.current_location_id) {
    return { ok: false, reason: 'They are not here.' };
  }
  const last = lastAccusedAt(db, accuserId);
  if (last !== undefined && now - last < ACCUSE_COOLDOWN_MS) {
    return { ok: false, reason: 'You have levelled an accusation too recently.' };
  }
  db.transaction(() => {
    recordAccusation(db, accuserId, targetId, now);
    markWanted(db, { userId: targetId, crime: 'accusation', finable: 1, fine: getWantedFine(db), victimId: null }, now);
  })();
  return { ok: true };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/law.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/law.ts src/world/law.test.ts
git commit -m "feat(4B): accuse — co-located, cooldown-gated player flagging"
```

---

### Task 5: `apprehend` (lawful kill via killPlayer)

**Files:**
- Modify: `src/world/law.ts`
- Test: `src/world/law.test.ts` (add `describe('apprehend')`)

**Interfaces:**
- Consumes: `killPlayer` from `./death.js` (returns `{ ok, reason?, corpseId?, fromLocationId?, respawnLocationId? }`); `getPlayer`; `isWanted`/`clearWanted`/`markWanted`.
- Produces: `apprehend(db, apprehenderId, targetId, now): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string }`.

**Setup note:** `killPlayer` needs a respawn point and at least the players involved. The test must set `respawn_location_id` (or `spawn_location_id`) via the config repo and place both players. Mirror the setup used in `src/world/death.test.ts`.

- [ ] **Step 1: Write the failing test** (append to `src/world/law.test.ts`)

```ts
import { apprehend, markWanted, isWanted } from './law.js';
import { setRespawnLocationId } from '../db/repositories/config.js';
import { getPlayer } from '../db/repositories/players.js';

describe('apprehend', () => {
  let db: Db;
  beforeEach(() => {
    db = mkDb();
    setRespawnLocationId(db, 'respawn');
  });

  it('kills a co-located wanted target, clears their wanted, leaves apprehender unflagged', () => {
    spawn(db, 'cop', 'loc1'); spawn(db, 'crook', 'loc1');
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const res = apprehend(db, 'cop', 'crook', 2000);
    expect(res.ok).toBe(true);
    expect(res.fromLocationId).toBe('loc1');
    expect(res.respawnLocationId).toBe('respawn');
    expect(getPlayer(db, 'crook')!.current_location_id).toBe('respawn');
    expect(isWanted(db, 'crook', 2000)).toBe(false);
    expect(isWanted(db, 'cop', 2000)).toBe(false);
  });

  it('rejects a non-wanted target and a non-co-located apprehender (mutating nothing)', () => {
    spawn(db, 'cop', 'loc1'); spawn(db, 'innocent', 'loc1'); spawn(db, 'far', 'loc2');
    expect(apprehend(db, 'cop', 'innocent', 2000).ok).toBe(false);
    markWanted(db, { userId: 'far', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    expect(apprehend(db, 'cop', 'far', 2000).ok).toBe(false);
    expect(isWanted(db, 'far', 2000)).toBe(true); // unchanged
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/law.test.ts`
Expected: FAIL (`apprehend` not exported).

- [ ] **Step 3: Implement `apprehend`** (append to `src/world/law.ts`; add `import { killPlayer } from './death.js';`)

```ts
export function apprehend(
  db: Db, apprehenderId: string, targetId: string, now: number,
): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string } {
  if (apprehenderId === targetId) return { ok: false, reason: 'You cannot apprehend yourself.' };
  const apprehender = getPlayer(db, apprehenderId);
  const target = getPlayer(db, targetId);
  if (!apprehender || apprehender.state !== 'active' || !apprehender.current_location_id) {
    return { ok: false, reason: 'You must be present to apprehend someone.' };
  }
  if (!target || target.state !== 'active' || !target.current_location_id) {
    return { ok: false, reason: 'There is no one here by that name.' };
  }
  if (apprehender.current_location_id !== target.current_location_id) {
    return { ok: false, reason: 'They are not here.' };
  }
  if (!isWanted(db, targetId, now)) return { ok: false, reason: 'They are not wanted — that would be murder.' };
  try {
    const result = db.transaction(() => {
      const r = killPlayer(db, targetId, now);
      if (!r.ok) throw new Error(r.reason ?? 'apprehension failed');
      clearWanted(db, targetId);
      return r;
    })();
    return { ok: true, corpseId: result.corpseId, fromLocationId: result.fromLocationId, respawnLocationId: result.respawnLocationId };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/law.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/law.ts src/world/law.test.ts
git commit -m "feat(4B): apprehend — lawful kill of a wanted target, clears status"
```

---

### Task 6: `payFine` (split restitution / sink)

**Files:**
- Modify: `src/world/law.ts`
- Test: `src/world/law.test.ts` (add `describe('payFine')`)

**Interfaces:**
- Consumes: `getBalance`/`addBalance` from `../db/repositories/players.js`; `getWantedRestitutionPct` (Task 2); `getWantedStatus`/`clearWanted`.
- Produces: `payFine(db, userId, now): { ok: boolean; reason?: string; paidVictim?: number; paidSink?: number }`.

- [ ] **Step 1: Write the failing test** (append to `src/world/law.test.ts`)

```ts
import { payFine } from './law.js';
import { getBalance, addBalance } from '../db/repositories/players.js';

describe('payFine', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('splits a fine: restitution to victim, remainder to sink, then clears', () => {
    spawn(db, 'crook', 'loc1'); spawn(db, 'victim', 'loc1');
    addBalance(db, 'crook', 500);
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: 'victim' }, 1000);
    const res = payFine(db, 'crook', 2000);
    expect(res).toMatchObject({ ok: true, paidVictim: 50, paidSink: 50 }); // default 50%
    expect(getBalance(db, 'crook')).toBe(400);
    expect(getBalance(db, 'victim')).toBe(50);
    expect(isWanted(db, 'crook', 2000)).toBe(false);
  });

  it('sinks the whole fine when there is no victim (accusation)', () => {
    spawn(db, 'crook', 'loc1');
    addBalance(db, 'crook', 500);
    markWanted(db, { userId: 'crook', crime: 'accusation', finable: 1, fine: 100, victimId: null }, 1000);
    const res = payFine(db, 'crook', 2000);
    expect(res).toMatchObject({ ok: true, paidVictim: 0, paidSink: 100 });
    expect(getBalance(db, 'crook')).toBe(400);
  });

  it('rejects when not wanted, not finable, or too poor (mutating nothing)', () => {
    spawn(db, 'crook', 'loc1');
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // not wanted
    markWanted(db, { userId: 'crook', crime: 'assault', finable: 0, fine: 100, victimId: null }, 1000);
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // not finable
    expect(isWanted(db, 'crook', 2000)).toBe(true);
    addBalance(db, 'crook', 50);
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1500);
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // balance 50 < fine 100
    expect(getBalance(db, 'crook')).toBe(50);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/law.test.ts`
Expected: FAIL (`payFine` not exported).

- [ ] **Step 3: Implement `payFine`** (append to `src/world/law.ts`; add `getBalance`/`addBalance` and `getWantedRestitutionPct` imports)

```ts
export function payFine(
  db: Db, userId: string, now: number,
): { ok: boolean; reason?: string; paidVictim?: number; paidSink?: number } {
  const w = getWantedStatus(db, userId, now);
  if (!w) return { ok: false, reason: 'You are not wanted.' };
  if (!w.finable) return { ok: false, reason: 'This crime cannot be settled with a fine.' };
  if (getBalance(db, userId) < w.fine) return { ok: false, reason: 'You cannot afford the fine.' };
  const victimCut = w.victim_id ? Math.round((w.fine * getWantedRestitutionPct(db)) / 100) : 0;
  const sinkCut = w.fine - victimCut;
  db.transaction(() => {
    addBalance(db, userId, -w.fine);
    if (w.victim_id && victimCut > 0) addBalance(db, w.victim_id, victimCut);
    clearWanted(db, userId);
  })();
  return { ok: true, paidVictim: victimCut, paidSink: sinkCut };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/law.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/law.ts src/world/law.test.ts
git commit -m "feat(4B): payFine — split restitution to victim, remainder to sink"
```

---

### Task 7: Auto-mark wanted on caught theft

**Files:**
- Modify: `src/world/trading.ts` (inside `attemptSteal`)
- Test: `src/world/tradingAttempt.test.ts` (add cases)

**Interfaces:**
- Consumes: `markWanted` (Task 3); `getWantedFine` (Task 2); `isWanted` (Task 3, test only).
- Touch point: `attemptSteal(db, thiefId, victimId, now, rng)` — current caught branch is `caught: success ? 0 : 1`; mark on `!success`.

- [ ] **Step 1: Write the failing test** (append to `src/world/tradingAttempt.test.ts`, mirroring its existing setup)

```ts
import { isWanted } from './law.js';

it('marks the thief wanted (crime=theft, victim recorded) only when caught', () => {
  // reuse this file's helper that creates two co-located players with an item on the victim
  // caught == steal FAILS, i.e. rng() >= steal_chance (default 0.5) -> use rng = () => 0.99
  const caught = attemptSteal(db, 'thief', 'victim', 1000, () => 0.99);
  expect(caught.outcome).toBe('caught');
  const w = getWanted(db, 'thief')!;
  expect(w.crime).toBe('theft');
  expect(w.victim_id).toBe('victim');
  expect(isWanted(db, 'thief', 1000)).toBe(true);
});

it('does not mark the thief wanted on a successful (uncaught) steal', () => {
  const ok = attemptSteal(db, 'thief', 'victim', 1000, () => 0.0); // success
  expect(ok.outcome).toBe('success');
  expect(getWanted(db, 'thief')).toBeUndefined();
});
```

> Import `getWanted` from `../db/repositories/wanted.js` in the test. Match the file's existing player/item setup (whatever helper it already uses).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/tradingAttempt.test.ts`
Expected: FAIL (thief not marked wanted).

- [ ] **Step 3: Wire the auto-mark** in `src/world/trading.ts` `attemptSteal`, right after `insertTheftAttempt(...)`:

```ts
// add imports at top of trading.ts:
import { markWanted } from './law.js';
import { getWantedFine } from '../db/repositories/config.js';

// inside attemptSteal, after insertTheftAttempt(...):
if (!success) {
  markWanted(db, { userId: thiefId, crime: 'theft', finable: 1, fine: getWantedFine(db), victimId }, now);
}
return { outcome: success ? 'success' : 'caught' };
```

> Verify no import cycle: `law.ts` imports `death.js`/`players`/`wanted`/`config` (never `trading.js`), so `trading.ts → law.ts` is acyclic.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/tradingAttempt.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/trading.ts src/world/tradingAttempt.test.ts
git commit -m "feat(4B): caught theft auto-marks the thief wanted"
```

---

### Task 8: Restriction gates — scheduled boarding + shop buy/sell

**Files:**
- Modify: `src/world/transit.ts` (inside `boardFlight`)
- Modify: `src/world/market.ts` (inside `buy` and `sell`)
- Test: `src/world/transitBoarding.test.ts` (add a case) and `src/world/marketBuy.test.ts` / `src/world/marketSell.test.ts` (add cases)

**Interfaces:**
- Consumes: `isWanted` (Task 3).
- Constraint: do **NOT** modify `canBoardTransit` (`src/world/prison.ts`) — `/charter` must stay exempt.

- [ ] **Step 1: Write the failing tests**

In `src/world/transitBoarding.test.ts` (mirror its existing boarding setup that makes `boardFlight` succeed):

```ts
import { markWanted } from './law.js';

it('a wanted player cannot board a scheduled flight', () => {
  // ... existing setup so boardFlight would otherwise succeed for 'u1' on route 'hub:dest' ...
  markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 900);
  const res = boardFlight(db, 'u1', 'hub:dest', 1000);
  expect(res.ok).toBe(false);
  expect(res.reason).toMatch(/wanted/i);
});
```

In `src/world/marketBuy.test.ts` and `src/world/marketSell.test.ts` (mirror each file's setup that makes buy/sell succeed):

```ts
import { markWanted } from './law.js';

it('shops refuse a wanted buyer', () => {
  // ... existing setup so buy would otherwise succeed ...
  markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 900);
  const res = buy(db, 'u1', /* itemId */, 1, 1000);
  expect(res.ok).toBe(false);
  expect(res.reason).toMatch(/wanted/i);
});
// analogous test for sell in marketSell.test.ts
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/world/transitBoarding.test.ts src/world/marketBuy.test.ts src/world/marketSell.test.ts`
Expected: FAIL (no wanted gate yet).

- [ ] **Step 3: Add the gates**

In `src/world/transit.ts`, add `import { isWanted } from './law.js';` and at the start of `boardFlight` (after resolving the player, before boarding succeeds):

```ts
if (isWanted(db, userId, now)) {
  return { ok: false, reason: "You're wanted — public transit won't take you. Find your own ship." };
}
```

In `src/world/market.ts`, add `import { isWanted } from './law.js';` and in **both** `buy` and `sell`, right after the existing `player.state !== 'active'` guard:

```ts
if (isWanted(db, userId, now)) return { ok: false, reason: "Merchants won't deal with a wanted criminal." };
```

> Verify no cycle: `law.ts` does not import `transit.js` or `market.js`. `market.ts → law.ts` and `transit.ts → law.ts` are acyclic.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/world/transitBoarding.test.ts src/world/marketBuy.test.ts src/world/marketSell.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/transit.ts src/world/market.ts src/world/transitBoarding.test.ts src/world/marketBuy.test.ts src/world/marketSell.test.ts
git commit -m "feat(4B): wanted blocks scheduled boarding and shop trade (charter exempt)"
```

---

### Task 9: Discord wanted-role helper (member-role management)

**Files:**
- Create: `src/discord/wantedRole.ts`
- Test: `src/discord/wantedRole.test.ts` (pure `wantedRoleActions` only)

**Interfaces:**
- Consumes: `getWantedRoleId` (Task 2); `listWanted` (Task 1); `sweepExpiredWanted` (Task 3); discord.js `Client`/`Guild`.
- Produces:
  - `wantedRoleActions(currentlyWanted: Set<string>, membersWithRole: Set<string>): { toAdd: string[]; toRemove: string[] }` (pure)
  - `setMemberWantedRole(guild: Guild, db: Db, userId: string, wanted: boolean): Promise<void>` (best-effort, catches)
  - `reconcileWantedRoles(client: Client, db: Db, now: number): Promise<void>`
  - `applyWantedRoleSweep(client: Client, db: Db, now: number): Promise<void>`

- [ ] **Step 1: Write the failing test** (pure decision logic — no live client)

```ts
// src/discord/wantedRole.test.ts
import { describe, it, expect } from 'vitest';
import { wantedRoleActions } from './wantedRole.js';

describe('wantedRoleActions', () => {
  it('adds wanted members lacking the role and removes role-holders no longer wanted', () => {
    const wanted = new Set(['a', 'b', 'c']);
    const hasRole = new Set(['b', 'd']);
    const { toAdd, toRemove } = wantedRoleActions(wanted, hasRole);
    expect(toAdd.sort()).toEqual(['a', 'c']);
    expect(toRemove).toEqual(['d']);
  });

  it('is a no-op when DB and roles already agree', () => {
    const s = new Set(['x']);
    expect(wantedRoleActions(s, new Set(['x']))).toEqual({ toAdd: [], toRemove: [] });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/discord/wantedRole.test.ts`
Expected: FAIL (cannot find `./wantedRole.js`).

- [ ] **Step 3: Write the helper**

```ts
// src/discord/wantedRole.ts
import type { Client, Guild } from 'discord.js';
import type { Db } from '../types.js';
import { getWantedRoleId } from '../db/repositories/config.js';
import { listWanted } from '../db/repositories/wanted.js';
import { sweepExpiredWanted } from '../world/law.js';

export function wantedRoleActions(
  currentlyWanted: Set<string>, membersWithRole: Set<string>,
): { toAdd: string[]; toRemove: string[] } {
  const toAdd = [...currentlyWanted].filter((id) => !membersWithRole.has(id));
  const toRemove = [...membersWithRole].filter((id) => !currentlyWanted.has(id));
  return { toAdd, toRemove };
}

export async function setMemberWantedRole(guild: Guild, db: Db, userId: string, wanted: boolean): Promise<void> {
  const roleId = getWantedRoleId(db);
  if (!roleId) return;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return;
  try {
    if (wanted) await member.roles.add(roleId);
    else await member.roles.remove(roleId);
  } catch (err) {
    console.warn(`wanted role ${wanted ? 'add' : 'remove'} failed for ${userId}:`, err);
  }
}

export async function reconcileWantedRoles(client: Client, db: Db, now: number): Promise<void> {
  const roleId = getWantedRoleId(db);
  if (!roleId) return;
  const wantedIds = new Set(listWanted(db, now).map((w) => w.user_id));
  for (const guild of client.guilds.cache.values()) {
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    await guild.members.fetch().catch(() => null);
    const membersWithRole = new Set(role.members.keys());
    const { toAdd, toRemove } = wantedRoleActions(wantedIds, membersWithRole);
    for (const id of toAdd) await setMemberWantedRole(guild, db, id, true);
    for (const id of toRemove) await setMemberWantedRole(guild, db, id, false);
  }
}

export async function applyWantedRoleSweep(client: Client, db: Db, now: number): Promise<void> {
  const expired = sweepExpiredWanted(db, now);
  const roleId = getWantedRoleId(db);
  if (!roleId || expired.length === 0) return;
  for (const guild of client.guilds.cache.values()) {
    if (!guild.roles.cache.get(roleId)) continue;
    for (const id of expired) await setMemberWantedRole(guild, db, id, false);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/discord/wantedRole.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/discord/wantedRole.ts src/discord/wantedRole.test.ts
git commit -m "feat(4B): wanted Discord member-role helper (actions/set/reconcile/sweep)"
```

---

### Task 10: Player commands — `/wanted`, `/accuse`, `/payfine`

**Files:**
- Create: `src/commands/wanted.ts`, `src/commands/accuse.ts`, `src/commands/payfine.ts`

**Interfaces:**
- Consumes: `Command` from `../types.js`; `getDb`; `getPlayer`; `getWantedStatus`/`listWanted` (Task 3/1); `accuse`/`payFine` (Tasks 4/6); `setMemberWantedRole` (Task 9).
- These are thin adapters (mirror `src/commands/loot.ts`). Verified by build + lint + manual; no unit test.

- [ ] **Step 1: Write `/wanted`**

```ts
// src/commands/wanted.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listWanted } from '../db/repositories/wanted.js';
import { getWantedStatus } from '../world/law.js';
import type { Command } from '../types.js';

function timeLeft(untilMs: number, now: number): string {
  const mins = Math.max(0, Math.round((untilMs - now) / 60000));
  return `${mins} min`;
}

const wanted: Command = {
  data: new SlashCommandBuilder()
    .setName('wanted')
    .setDescription('See who is wanted, or inspect one character.')
    .addUserOption((o) => o.setName('player').setDescription('Inspect a specific character')),
  async execute(interaction) {
    const db = getDb();
    const now = Date.now();
    const target = interaction.options.getUser('player');
    if (target) {
      const w = getWantedStatus(db, target.id, now);
      const name = getPlayer(db, target.id)?.character_name ?? target.username;
      await interaction.reply({
        content: w
          ? `**${name}** is WANTED for ${w.crime}. Fine: ${w.fine}${w.finable ? '' : ' (unpayable)'}. Expires in ${timeLeft(w.wanted_until, now)}.`
          : `**${name}** is not wanted.`,
        ephemeral: true,
      });
      return;
    }
    const list = listWanted(db, now);
    const lines = list.map((w) => `• ${getPlayer(db, w.user_id)?.character_name ?? w.user_id} — ${w.crime} (${timeLeft(w.wanted_until, now)})`);
    await interaction.reply({ content: lines.length ? `**Wanted:**\n${lines.join('\n')}` : 'No one is currently wanted.', ephemeral: true });
  },
};
export default wanted;
```

- [ ] **Step 2: Write `/accuse`**

```ts
// src/commands/accuse.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { accuse } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import type { Command } from '../types.js';

const accuseCmd: Command = {
  data: new SlashCommandBuilder()
    .setName('accuse')
    .setDescription('Accuse a character present with you of a crime.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you accuse?').setRequired(true)),
  async execute(interaction) {
    const db = getDb();
    const target = interaction.options.getUser('player', true);
    const res = accuse(db, interaction.user.id, target.id, Date.now());
    if (res.ok && interaction.guild) await setMemberWantedRole(interaction.guild, db, target.id, true);
    await interaction.reply({
      content: res.ok ? `You accuse ${target}. They are now WANTED.` : `Cannot accuse: ${res.reason}`,
      ephemeral: !res.ok,
    });
  },
};
export default accuseCmd;
```

> `/accuse` success is announced non-ephemerally so the location sees the accusation; failures are ephemeral.

- [ ] **Step 3: Write `/payfine`**

```ts
// src/commands/payfine.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { payFine } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import type { Command } from '../types.js';

const payfine: Command = {
  data: new SlashCommandBuilder().setName('payfine').setDescription('Pay off your wanted status for a lower crime.'),
  async execute(interaction) {
    const db = getDb();
    const res = payFine(db, interaction.user.id, Date.now());
    if (res.ok && interaction.guild) await setMemberWantedRole(interaction.guild, db, interaction.user.id, false);
    await interaction.reply({
      content: res.ok
        ? `Fine paid. ${res.paidVictim ? `${res.paidVictim} in restitution, ` : ''}${res.paidSink} to the state. You are no longer wanted.`
        : `Cannot pay fine: ${res.reason}`,
      ephemeral: true,
    });
  },
};
export default payfine;
```

- [ ] **Step 4: Build + lint**

Run: `npm run build && npm run lint`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/commands/wanted.ts src/commands/accuse.ts src/commands/payfine.ts
git commit -m "feat(4B): /wanted, /accuse, /payfine commands"
```

---

### Task 11: `/apprehend` command (public takedown + view swap)

**Files:**
- Create: `src/commands/apprehend.ts`

**Interfaces:**
- Consumes: `apprehend` (Task 5); `buildMovementDeps` (`grantView`/`revokeView`/`announce`); `setMemberWantedRole` (Task 9); `getPlayer`. Mirror the death flow in `src/discord/encounterFlow.ts`.

- [ ] **Step 1: Write `/apprehend`**

```ts
// src/commands/apprehend.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { apprehend } from '../world/law.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import type { Command } from '../types.js';

const apprehendCmd: Command = {
  data: new SlashCommandBuilder()
    .setName('apprehend')
    .setDescription('Take down a wanted character present with you.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you apprehend?').setRequired(true)),
  async execute(interaction) {
    const db = getDb();
    const target = interaction.options.getUser('player', true);
    const res = apprehend(db, interaction.user.id, target.id, Date.now());
    if (!res.ok) {
      await interaction.reply({ content: `Cannot apprehend: ${res.reason}`, ephemeral: true });
      return;
    }
    const deps = buildMovementDeps(interaction.client, db);
    await deps.revokeView(target.id, res.fromLocationId!);
    await deps.grantView(target.id, res.respawnLocationId!);
    if (interaction.guild) await setMemberWantedRole(interaction.guild, db, target.id, false);
    const name = getPlayer(db, target.id)?.character_name ?? target.username;
    await deps.announce(res.fromLocationId!, `⚖️ ${interaction.user} apprehends the wanted ${name}. Their corpse remains where they fell.`);
    await interaction.reply({ content: `You apprehend ${name}. Justice is served.`, ephemeral: true });
  },
};
export default apprehendCmd;
```

- [ ] **Step 2: Build + lint**

Run: `npm run build && npm run lint`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/commands/apprehend.ts
git commit -m "feat(4B): /apprehend — public takedown with view swap"
```

---

### Task 12: GM controls under existing `/gm config` and `/gm player` groups

**Files:**
- Modify: `src/commands/gm.ts`

**Interfaces:**
- Consumes: config setters (Task 2); `markWanted`/`clearWanted` (Task 3); `setMemberWantedRole` (Task 9); `getWantedFine`.
- Constraint: add subcommands ONLY inside the existing `config` and `player` groups (no new top-level group). Keep the `isGm` gate.

- [ ] **Step 1: Add the builder subcommands**

In the existing `/gm config` subcommand group (`.setName('config')`), append:

```ts
.addSubcommand((s) => s.setName('wanted-role').setDescription('Set the wanted role')
  .addRoleOption((o) => o.setName('role').setDescription('Wanted role').setRequired(true)))
.addSubcommand((s) => s.setName('wanted-duration').setDescription('Set wanted duration (ms)')
  .addIntegerOption((o) => o.setName('ms').setDescription('Duration in ms').setRequired(true).setMinValue(1)))
.addSubcommand((s) => s.setName('wanted-fine').setDescription('Set the base fine (credits)')
  .addIntegerOption((o) => o.setName('credits').setDescription('Fine in credits').setRequired(true).setMinValue(0)))
.addSubcommand((s) => s.setName('restitution-pct').setDescription('Percent of a fine paid to the victim')
  .addIntegerOption((o) => o.setName('pct').setDescription('0-100').setRequired(true).setMinValue(0).setMaxValue(100)))
```

In the existing `/gm player` subcommand group, append:

```ts
.addSubcommand((s) => s.setName('set-wanted').setDescription('Mark a player wanted')
  .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
  .addStringOption((o) => o.setName('crime').setDescription('Crime label (default: gm)'))
  .addBooleanOption((o) => o.setName('finable').setDescription('Can it be paid off? (default: true)'))
  .addIntegerOption((o) => o.setName('fine').setDescription('Fine credits (default: config)')))
.addSubcommand((s) => s.setName('clear-wanted').setDescription('Clear a player\'s wanted status')
  .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true)))
```

- [ ] **Step 2: Add the dispatch handlers**

Add the imports at the top of `gm.ts`:

```ts
import { setWantedRoleId, setWantedDurationMs, setWantedFine, setWantedRestitutionPct, getWantedFine } from '../db/repositories/config.js';
import { markWanted, clearWanted } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
```

In the `group === 'config'` branch, add cases (match how the existing `respawn`/`gm-role` cases read options and reply):

```ts
if (sub === 'wanted-role') { setWantedRoleId(db, interaction.options.getRole('role', true).id); await interaction.reply({ content: 'Wanted role set.', ephemeral: true }); return; }
if (sub === 'wanted-duration') { setWantedDurationMs(db, interaction.options.getInteger('ms', true)); await interaction.reply({ content: 'Wanted duration set.', ephemeral: true }); return; }
if (sub === 'wanted-fine') { setWantedFine(db, interaction.options.getInteger('credits', true)); await interaction.reply({ content: 'Wanted fine set.', ephemeral: true }); return; }
if (sub === 'restitution-pct') { setWantedRestitutionPct(db, interaction.options.getInteger('pct', true)); await interaction.reply({ content: 'Restitution percent set.', ephemeral: true }); return; }
```

In the `group === 'player'` branch, add cases:

```ts
if (sub === 'set-wanted') {
  const p = interaction.options.getUser('player', true);
  const finable = (interaction.options.getBoolean('finable') ?? true) ? 1 : 0;
  markWanted(db, {
    userId: p.id,
    crime: interaction.options.getString('crime') ?? 'gm',
    finable,
    fine: interaction.options.getInteger('fine') ?? getWantedFine(db),
    victimId: null,
  }, Date.now());
  if (interaction.guild) await setMemberWantedRole(interaction.guild, db, p.id, true);
  await interaction.reply({ content: `${p} is now wanted.`, ephemeral: true });
  return;
}
if (sub === 'clear-wanted') {
  const p = interaction.options.getUser('player', true);
  clearWanted(db, p.id);
  if (interaction.guild) await setMemberWantedRole(interaction.guild, db, p.id, false);
  await interaction.reply({ content: `${p} is no longer wanted.`, ephemeral: true });
  return;
}
```

> Match the exact local variable names already used in `gm.ts` for the resolved subcommand-group and subcommand (e.g. `group`/`sub`); adjust if the file names them differently.

- [ ] **Step 3: Verify the command builder still validates (≤25 options)**

Run: `npm run build`
Expected: no error. (No new top-level option was added; both groups already existed.)

- [ ] **Step 4: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(4B): GM wanted config + set/clear-wanted under existing groups"
```

---

### Task 13: Startup reconcile + interval sweep wiring

**Files:**
- Modify: `src/events/ready.ts`

**Interfaces:**
- Consumes: `reconcileWantedRoles`/`applyWantedRoleSweep` (Task 9); `getConfig` (already imported in ready.ts).

- [ ] **Step 1: Add the wiring** in `src/events/ready.ts` `execute`, alongside the existing reconcile/`setInterval` calls (after the mining block):

```ts
// imports
import { reconcileWantedRoles, applyWantedRoleSweep } from '../discord/wantedRole.js';

// inside execute(), after the mining setInterval:
await reconcileWantedRoles(client, db, Date.now());
const wantedSweepSec = Number(getConfig(db, 'wanted_sweep_seconds') ?? 60);
setInterval(() => { void applyWantedRoleSweep(client, getDb(), Date.now()); }, wantedSweepSec * 1000);
```

> Use the same `client`/`db` locals the surrounding reconcile calls use; mirror their exact call shape (e.g. if others call `getDb()` inside the interval, do the same).

- [ ] **Step 2: Build**

Run: `npm run build`
Expected: no errors.

- [ ] **Step 3: Full suite + lint**

Run: `npm test && npm run lint`
Expected: all tests pass (prior 295 + the new 4B tests), lint clean.

- [ ] **Step 4: Commit**

```bash
git add src/events/ready.ts
git commit -m "feat(4B): reconcile wanted roles on startup + interval expiry sweep"
```

---

## Post-implementation (controller, after final review)

- New command surface to register on deploy: **`/wanted`**, **`/accuse`**, **`/apprehend`**, **`/payfine`**, plus the `/gm config wanted-*` / `/gm config restitution-pct` and `/gm player set-wanted` / `/gm player clear-wanted` subcommands. **`npm run deploy`** is required after merge.
- New operational requirement: the bot needs the **Manage Roles** permission, and the configured **wanted role must sit below the bot's highest role** (set it with `/gm config wanted-role`). Surface this to the user at merge.

## Self-Review (completed during planning)

- **Spec coverage:** wanted model (T1/T3); config incl. restitution split (T2); auto-mark on caught theft (T7); accuse w/ cooldown+co-location (T4); apprehend via killPlayer, apprehender unflagged (T5); payFine split incl. no-victim sink + non-finable rejection (T6); restrictions on scheduled boarding + shops with charter exempt (T8 — gate placed in `boardFlight`, NOT `canBoardTransit`); native role mirror w/ reconcile+sweep (T9/T13); `/wanted`,`/accuse`,`/apprehend`,`/payfine` (T10/T11); GM controls under existing groups, 25-cap respected (T12). Severe-crime `finable=0` seam exercised by a T6 test. All covered.
- **Placeholder scan:** none — every code step is concrete. Test-setup steps that depend on existing helpers (config.test mkDb, tradingAttempt/market/boarding fixtures, players `createPlayer` shape) are flagged with a note to match the real signature; values themselves are explicit.
- **Type consistency:** `WantedRow.finable` is `0|1` everywhere; `markWanted` arg `victimId`/row `victim_id` mapping is consistent; `apprehend`/`killPlayer` return shapes align; `isWanted(db,userId,now)` signature identical across consumers (T7/T8/T9).
