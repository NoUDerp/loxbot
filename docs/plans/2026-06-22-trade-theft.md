# Transfer, Trade & Theft (Phase 3C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Player-to-player `/give` (one-way), `/trade` (propose/accept barter, atomic swap), and `/steal` (chance + catch risk, peek-then-pick), all co-located, reusing the Phase 3A holder-move primitives + provenance history.

**Architecture:** Promote the existing private `moveStack`/`moveInstanceBetween` primitives to exported holder↔holder moves; add a pure `world/trading.ts` (`giveOne`, `executeTrade`, `attemptSteal`, `stealItem`) with `rng`/`now` injected and no discord.js; add a `theft_log` table + repo (audit, cooldown source, Phase 4 "wanted" seam) and two config keys; thin command adapters (`/give`, `/trade`, `/steal`, `/gm steal`).

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js. Time injected as `now: number`; randomness injected as `rng: () => number` (`[0,1)`). No `Date.now()`/`Math.random()` in those modules.
- All three operations require the two players to be **co-located**: both `getPlayer` exist, both `state==='active'`, equal non-null `current_location_id`, and not the same user.
- Reuse the 3A move primitives; do NOT reimplement item movement. New unique-instance history events are `given` / `traded` / `stolen`. Fungible stacks carry no per-unit history (same as 3A).
- Trade swaps and any multi-row move run inside `db.transaction`. `executeTrade` re-validates both sides BEFORE moving and moves nothing on failure (atomic).
- Steal is two-phase: `attemptSteal` (validate + cooldown + roll + log) then, only on success, `stealItem` (re-validate + take). Cooldown is enforced server-side in `attemptSteal`. Component values are never trusted as authorization — `stealItem`/trade-Accept re-validate.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) theft_log table
    repositories/
      theftLog.ts                   (new) insert / lastStealAt / listRecentCaught
      config.ts                     (modify) steal_chance + steal_cooldown_seconds accessors
  world/
    inventory.ts                    (modify) export moveStack + moveInstanceBetween
    trading.ts                      (new) giveOne / executeTrade / attemptSteal / stealItem
  commands/
    give.ts                         (new) /give
    trade.ts                        (new) /trade
    steal.ts                        (new) /steal
    gm.ts                           (modify) /gm steal chance|cooldown
  types.ts                          (modify) TheftLogRow, TradeItem, StealOutcome
README.md                          (modify) Transfer/Trade/Theft section
```

---

### Task 1: theft_log schema + types + repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/theftLog.ts`
- Test: `src/db/repositories/theftLog.test.ts`

**Interfaces:**
- Produces (types): `TheftLogRow { id, thief_id, victim_id, location_id, caught: 0|1, at }`; `type TradeItem = { kind: 'stack'; itemId: string; qty: number } | { kind: 'instance'; instanceId: number }`; `type StealOutcome = { outcome: 'rejected'; reason: string } | { outcome: 'empty' } | { outcome: 'caught' } | { outcome: 'success' }`.
- Produces (repo): `insertTheftAttempt(db, row: { thief_id, victim_id, location_id, caught, at })`, `lastStealAt(db, thiefId): number | undefined`, `listRecentCaught(db, since: number): TheftLogRow[]`.

- [ ] **Step 1: Append the table to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS theft_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thief_id TEXT NOT NULL,
  victim_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  caught INTEGER NOT NULL,
  at INTEGER NOT NULL
);
```

- [ ] **Step 2: Add types to `src/types.ts`**

```ts
export interface TheftLogRow {
  id: number;
  thief_id: string;
  victim_id: string;
  location_id: string;
  caught: 0 | 1;
  at: number;
}
export type TradeItem =
  | { kind: 'stack'; itemId: string; qty: number }
  | { kind: 'instance'; instanceId: number };
export type StealOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'empty' }
  | { outcome: 'caught' }
  | { outcome: 'success' };
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/theftLog.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { insertTheftAttempt, lastStealAt, listRecentCaught } from './theftLog.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('theftLog repo', () => {
  it('records attempts and reports the thief last-attempt time', () => {
    const db = freshDb();
    expect(lastStealAt(db, 'thief')).toBeUndefined();
    insertTheftAttempt(db, { thief_id: 'thief', victim_id: 'v1', location_id: 'loc1', caught: 0, at: 1000 });
    insertTheftAttempt(db, { thief_id: 'thief', victim_id: 'v2', location_id: 'loc1', caught: 1, at: 5000 });
    expect(lastStealAt(db, 'thief')).toBe(5000);
    expect(lastStealAt(db, 'other')).toBeUndefined();
  });
  it('lists recent caught attempts (the Phase 4 wanted seam)', () => {
    const db = freshDb();
    insertTheftAttempt(db, { thief_id: 'a', victim_id: 'v', location_id: 'loc1', caught: 0, at: 1000 }); // success, not caught
    insertTheftAttempt(db, { thief_id: 'b', victim_id: 'v', location_id: 'loc1', caught: 1, at: 2000 }); // caught, old
    insertTheftAttempt(db, { thief_id: 'c', victim_id: 'v', location_id: 'loc1', caught: 1, at: 9000 }); // caught, recent
    const recent = listRecentCaught(db, 3000);
    expect(recent.map((r) => r.thief_id)).toEqual(['c']);
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/theftLog.test.ts`
Expected: FAIL — cannot find module `./theftLog.js`.

- [ ] **Step 5: Implement `src/db/repositories/theftLog.ts`**

```ts
import type { Db, TheftLogRow } from '../../types.js';

export function insertTheftAttempt(
  db: Db,
  row: { thief_id: string; victim_id: string; location_id: string; caught: 0 | 1; at: number },
): void {
  db.prepare(
    `INSERT INTO theft_log (thief_id, victim_id, location_id, caught, at)
     VALUES (@thief_id, @victim_id, @location_id, @caught, @at)`,
  ).run(row);
}

export function lastStealAt(db: Db, thiefId: string): number | undefined {
  const row = db.prepare('SELECT MAX(at) AS last FROM theft_log WHERE thief_id = ?').get(thiefId) as { last: number | null };
  return row.last ?? undefined;
}

export function listRecentCaught(db: Db, since: number): TheftLogRow[] {
  return db.prepare('SELECT * FROM theft_log WHERE caught = 1 AND at >= ? ORDER BY at').all(since) as TheftLogRow[];
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/theftLog.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/theftLog.ts src/db/repositories/theftLog.test.ts
git commit -m "feat: add theft_log schema, types, and repository"
```

---

### Task 2: Export move primitives + `giveOne`

**Files:**
- Modify: `src/world/inventory.ts` (export two existing functions)
- Create: `src/world/trading.ts`
- Test: `src/world/tradingGive.test.ts`

**Interfaces:**
- Consumes: `moveStack(db, from: Holder, to: Holder, itemId, qty)` and `moveInstanceBetween(db, instanceId, from: Holder, to: Holder, event, now)` (now exported from inventory.ts); `getPlayer` (players); `Db`/`Holder`/`TradeItem`.
- Produces: `giveOne(db, fromUserId, toUserId, ref: TradeItem, now): { ok: boolean; reason?: string }`. Also the private `sharedLocation` and `moveOne` helpers that later tasks reuse.

- [ ] **Step 1: Export the two primitives in `src/world/inventory.ts`**

Change the two function declarations from private to exported (no body change):
```ts
export function moveStack(db: Db, from: Holder, to: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
```
```ts
export function moveInstanceBetween(db: Db, instanceId: number, from: Holder, to: Holder, event: string, now: number): { ok: boolean; reason?: string } {
```

- [ ] **Step 2: Write the failing test** in `src/world/tradingGive.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { giveOne } from './trading.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'a', characterName: 'A', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'B', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('giveOne', () => {
  it('gives a fungible stack unit to a co-located player', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 3, 0);
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 2 }, 1).ok).toBe(true);
    expect(getStack(db, 'player', 'a', 'ore')?.quantity).toBe(1);
    expect(getStack(db, 'player', 'b', 'ore')?.quantity).toBe(2);
  });
  it('gives a unique instance with given history', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'a', '[]');
    expect(giveOne(db, 'a', 'b', { kind: 'instance', instanceId: id }, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'b' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'given', at: 5 }]);
  });
  it('rejects when not co-located', () => {
    const db = world();
    setPlayerLocation(db, 'b', null);
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 1, 0);
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 1 }, 1).ok).toBe(false);
  });
  it('rejects giving to yourself', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 1, 0);
    expect(giveOne(db, 'a', 'a', { kind: 'stack', itemId: 'ore', qty: 1 }, 1).ok).toBe(false);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/tradingGive.test.ts`
Expected: FAIL — cannot find module `./trading.js`.

- [ ] **Step 4: Implement `src/world/trading.ts`**

```ts
import { getPlayer } from '../db/repositories/players.js';
import { moveInstanceBetween, moveStack } from './inventory.js';
import type { Db, Holder, TradeItem } from '../types.js';

/** The shared active location of two distinct players, or null if they can't interact. */
export function sharedLocation(db: Db, aId: string, bId: string): string | null {
  if (aId === bId) return null;
  const a = getPlayer(db, aId);
  const b = getPlayer(db, bId);
  if (!a || a.state !== 'active' || !a.current_location_id) return null;
  if (!b || b.state !== 'active' || b.current_location_id !== a.current_location_id) return null;
  return a.current_location_id;
}

/** Move one TradeItem between two holders, stamping `event` on unique instances. */
export function moveOne(db: Db, from: Holder, to: Holder, ref: TradeItem, event: string, now: number): { ok: boolean; reason?: string } {
  if (ref.kind === 'stack') return moveStack(db, from, to, ref.itemId, ref.qty);
  return moveInstanceBetween(db, ref.instanceId, from, to, event, now);
}

export function giveOne(db: Db, fromUserId: string, toUserId: string, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, fromUserId, toUserId)) return { ok: false, reason: 'You must both be at the same location.' };
  return moveOne(db, { type: 'player', id: fromUserId }, { type: 'player', id: toUserId }, ref, 'given', now);
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/tradingGive.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/world/inventory.ts src/world/trading.ts src/world/tradingGive.test.ts
git commit -m "feat: export move primitives and add giveOne"
```

---

### Task 3: `executeTrade` (atomic barter swap)

**Files:**
- Modify: `src/world/trading.ts` (append)
- Test: `src/world/tradingTrade.test.ts`

**Interfaces:**
- Consumes: `getStack` (inventoryStacks), `getInstance` (itemInstances); `sharedLocation`/`moveOne` (Task 2).
- Produces: `executeTrade(db, proposerId, targetId, give: TradeItem[], want: TradeItem[], now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** in `src/world/tradingTrade.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { executeTrade } from './trading.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'gem', name: 'Gem', description: '', rarity: 'rare', value: 9, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'a', characterName: 'A', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'B', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('executeTrade', () => {
  it('atomically swaps give for want with traded history', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 5, 0);
    const sword = createInstance(db, 'sword', 'player', 'b', '[]');
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'instance', instanceId: sword }], 7);
    expect(r.ok).toBe(true);
    expect(getStack(db, 'player', 'b', 'ore')?.quantity).toBe(5);
    expect(getStack(db, 'player', 'a', 'ore')).toBeUndefined();
    expect(getInstance(db, sword)).toMatchObject({ holder_type: 'player', holder_id: 'a' });
    expect(JSON.parse(getInstance(db, sword)!.history)).toEqual([{ event: 'traded', at: 7 }]);
  });
  it('rejects and moves nothing when the target lacks a wanted item', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 5, 0);
    // b has no gem
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'stack', itemId: 'gem', qty: 1 }], 7);
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'a', 'ore')?.quantity).toBe(5); // unchanged — atomic
    expect(getStack(db, 'player', 'b', 'ore')).toBeUndefined();
  });
  it('rejects and moves nothing when the proposer lacks an offered item', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'b' }, 'gem', 1, 0);
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'stack', itemId: 'gem', qty: 1 }], 7);
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'b', 'gem')?.quantity).toBe(1); // unchanged
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/tradingTrade.test.ts`
Expected: FAIL — `executeTrade` is not exported.

- [ ] **Step 3: Append to `src/world/trading.ts`**

Add to the import block (merge): `getStack` from `'../db/repositories/inventoryStacks.js'`; `getInstance` from `'../db/repositories/itemInstances.js'`.
Append:
```ts
function holderHas(db: Db, holder: Holder, ref: TradeItem): boolean {
  if (ref.kind === 'stack') return (getStack(db, holder.type, holder.id, ref.itemId)?.quantity ?? 0) >= ref.qty && ref.qty > 0;
  const inst = getInstance(db, ref.instanceId);
  return !!inst && inst.holder_type === holder.type && inst.holder_id === holder.id;
}

export function executeTrade(
  db: Db,
  proposerId: string,
  targetId: string,
  give: TradeItem[],
  want: TradeItem[],
  now: number,
): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, proposerId, targetId)) return { ok: false, reason: 'You must both be at the same location.' };
  const p: Holder = { type: 'player', id: proposerId };
  const t: Holder = { type: 'player', id: targetId };
  for (const g of give) if (!holderHas(db, p, g)) return { ok: false, reason: 'You no longer have what you offered.' };
  for (const w of want) if (!holderHas(db, t, w)) return { ok: false, reason: 'They no longer have what you asked for.' };
  db.transaction(() => {
    for (const g of give) moveOne(db, p, t, g, 'traded', now);
    for (const w of want) moveOne(db, t, p, w, 'traded', now);
  })();
  return { ok: true };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/tradingTrade.test.ts src/world/tradingGive.test.ts`
Expected: PASS (trade 3 + give 4).

- [ ] **Step 5: Commit**

```bash
git add src/world/trading.ts src/world/tradingTrade.test.ts
git commit -m "feat: add executeTrade atomic barter swap"
```

---

### Task 4: Steal config accessors + `attemptSteal`

**Files:**
- Modify: `src/db/repositories/config.ts`, `src/world/trading.ts` (append)
- Test: `src/world/tradingAttempt.test.ts`

**Interfaces:**
- Consumes: `getConfig`/`setConfig` (config); `holderContents` (inventory); `insertTheftAttempt`/`lastStealAt` (theftLog); `sharedLocation` (Task 2).
- Produces (config): `getStealChance(db): number` (default 0.5), `setStealChance(db, n)`, `getStealCooldownSeconds(db): number` (default 300), `setStealCooldownSeconds(db, n)`. (trading): `attemptSteal(db, thiefId, victimId, now, rng: () => number): StealOutcome`.

- [ ] **Step 1: Add config accessors to `src/db/repositories/config.ts`**

```ts
export function getStealChance(db: Db): number {
  const v = getConfig(db, 'steal_chance');
  return v === undefined ? 0.5 : Number(v);
}
export function setStealChance(db: Db, value: number): void {
  setConfig(db, 'steal_chance', String(value));
}
export function getStealCooldownSeconds(db: Db): number {
  const v = getConfig(db, 'steal_cooldown_seconds');
  return v === undefined ? 300 : Number(v);
}
export function setStealCooldownSeconds(db: Db, value: number): void {
  setConfig(db, 'steal_cooldown_seconds', String(value));
}
```

- [ ] **Step 2: Write the failing test** in `src/world/tradingAttempt.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { lastStealAt } from '../db/repositories/theftLog.js';
import { setStealCooldownSeconds } from '../db/repositories/config.js';
import { attemptSteal } from './trading.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  createPlayer(db, { userId: 'thief', characterName: 'T', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'victim', characterName: 'V', species: 's', locationId: 'loc1', now: 0 });
  giveItem(db, { type: 'player', id: 'victim' }, 'ore', 5, 0);
  return db;
}

describe('attemptSteal', () => {
  it('rejects stealing from yourself or when not co-located', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'thief', 1, () => 0).outcome).toBe('rejected');
    setPlayerLocation(db, 'victim', null);
    expect(attemptSteal(db, 'thief', 'victim', 1, () => 0).outcome).toBe('rejected');
  });
  it('returns empty (no log) when the victim has nothing', () => {
    const db = world();
    createPlayer(db, { userId: 'broke', characterName: 'X', species: 's', locationId: 'loc1', now: 0 });
    expect(attemptSteal(db, 'thief', 'broke', 1, () => 0).outcome).toBe('empty');
    expect(lastStealAt(db, 'thief')).toBeUndefined();
  });
  it('succeeds when rng is below chance and logs (caught=0)', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'victim', 1000, () => 0.1).outcome).toBe('success'); // 0.1 < 0.5
    expect(lastStealAt(db, 'thief')).toBe(1000);
  });
  it('is caught when rng is at/above chance and logs', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'victim', 1000, () => 0.9).outcome).toBe('caught'); // 0.9 >= 0.5
    expect(lastStealAt(db, 'thief')).toBe(1000);
  });
  it('rejects a second attempt within the cooldown window', () => {
    const db = world();
    setStealCooldownSeconds(db, 60); // 60s
    attemptSteal(db, 'thief', 'victim', 1000, () => 0.9);
    expect(attemptSteal(db, 'thief', 'victim', 1000 + 30_000, () => 0.1).outcome).toBe('rejected'); // 30s < 60s
    expect(attemptSteal(db, 'thief', 'victim', 1000 + 61_000, () => 0.1).outcome).toBe('success'); // past cooldown
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/tradingAttempt.test.ts`
Expected: FAIL — `attemptSteal` is not exported.

- [ ] **Step 4: Append to `src/world/trading.ts`**

Add to the import block (merge): `holderContents` from `'./inventory.js'`; `insertTheftAttempt, lastStealAt` from `'../db/repositories/theftLog.js'`; `getStealChance, getStealCooldownSeconds` from `'../db/repositories/config.js'`; add `StealOutcome` to the `'../types.js'` type import.
Append:
```ts
export function attemptSteal(db: Db, thiefId: string, victimId: string, now: number, rng: () => number): StealOutcome {
  const loc = sharedLocation(db, thiefId, victimId);
  if (!loc) return { outcome: 'rejected', reason: 'You must both be at the same location.' };
  const last = lastStealAt(db, thiefId);
  if (last !== undefined && now - last < getStealCooldownSeconds(db) * 1000) {
    return { outcome: 'rejected', reason: 'You need to lay low a while longer.' };
  }
  const contents = holderContents(db, { type: 'player', id: victimId });
  if (contents.stacks.length === 0 && contents.instances.length === 0) return { outcome: 'empty' };
  const success = rng() < getStealChance(db);
  insertTheftAttempt(db, { thief_id: thiefId, victim_id: victimId, location_id: loc, caught: success ? 0 : 1, at: now });
  return { outcome: success ? 'success' : 'caught' };
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/tradingAttempt.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/config.ts src/world/trading.ts src/world/tradingAttempt.test.ts
git commit -m "feat: add steal config accessors and attemptSteal roll"
```

---

### Task 5: `stealItem` (the take)

**Files:**
- Modify: `src/world/trading.ts` (append)
- Test: `src/world/tradingSteal.test.ts`

**Interfaces:**
- Consumes: `sharedLocation`/`moveOne` (Task 2).
- Produces: `stealItem(db, thiefId, victimId, ref: TradeItem, now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** in `src/world/tradingSteal.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { stealItem } from './trading.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'thief', characterName: 'T', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'victim', characterName: 'V', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('stealItem', () => {
  it('takes a fungible unit from the victim', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'victim' }, 'ore', 3, 0);
    expect(stealItem(db, 'thief', 'victim', { kind: 'stack', itemId: 'ore', qty: 1 }, 5).ok).toBe(true);
    expect(getStack(db, 'player', 'victim', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'player', 'thief', 'ore')?.quantity).toBe(1);
  });
  it('takes a unique instance with stolen history', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'victim', '[]');
    expect(stealItem(db, 'thief', 'victim', { kind: 'instance', instanceId: id }, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'thief' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'stolen', at: 5 }]);
  });
  it('fizzles when the victim slipped away (not co-located)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'victim' }, 'ore', 3, 0);
    setPlayerLocation(db, 'victim', null);
    expect(stealItem(db, 'thief', 'victim', { kind: 'stack', itemId: 'ore', qty: 1 }, 5).ok).toBe(false);
  });
  it('fizzles when the victim no longer holds the item', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'victim', '[]');
    // someone else already took it
    expect(stealItem(db, 'thief', 'victim', { kind: 'instance', instanceId: id + 1 }, 5).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/tradingSteal.test.ts`
Expected: FAIL — `stealItem` is not exported.

- [ ] **Step 3: Append to `src/world/trading.ts`**

```ts
export function stealItem(db: Db, thiefId: string, victimId: string, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  if (!sharedLocation(db, thiefId, victimId)) return { ok: false, reason: 'They slipped away before you could.' };
  return moveOne(db, { type: 'player', id: victimId }, { type: 'player', id: thiefId }, ref, 'stolen', now);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/tradingSteal.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/trading.ts src/world/tradingSteal.test.ts
git commit -m "feat: add stealItem take with re-validation"
```

---

### Task 6: `/give` command

**Files:**
- Create: `src/commands/give.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `giveOne`, `getItemDef`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/give`.

- [ ] **Step 1: Implement `src/commands/give.ts`**

(Thin adapter; mirror `src/commands/drop.ts`'s select/collector pattern — read it first. The option value encodes `stack:<itemId>` or `instance:<instanceId>`; `giveOne` re-validates co-location. No unit test, like other commands.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { giveOne } from '../world/trading.js';
import type { Command } from '../types.js';

const give: Command = {
  data: new SlashCommandBuilder().setName('give').setDescription('Give an item to someone at your location.')
    .addUserOption((o) => o.setName('to').setDescription('Who to give to').setRequired(true)),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const target = interaction.options.getUser('to', true);
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to give items.', ephemeral: true });
      return;
    }
    if (target.id === userId) {
      await interaction.reply({ content: "You can't give to yourself.", ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'You have nothing to give.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('give:item').setPlaceholder('Give what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: `Choose an item to give to ${target}:`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? giveOne(db, userId, target.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
        : giveOne(db, userId, target.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
      const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
      await interaction.editReply({ content: result.ok ? `You give ${name} to ${target}.` : `Cannot give: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Give cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default give;
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass.

- [ ] **Step 3: Commit**

```bash
git add src/commands/give.ts
git commit -m "feat: add /give command"
```

---

### Task 7: `/trade` command

**Files:**
- Create: `src/commands/trade.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `getItemDef`, `executeTrade`, `sharedLocation`, `Command`, discord.js components/buttons.
- Produces: default-exported `Command` for `/trade`.

- [ ] **Step 1: Implement `src/commands/trade.ts`**

(The requested side is given as slash options — `want-item` (a catalog item id) + `want-qty` — so no second select is needed; the offered side is chosen via a select of the proposer's inventory so unique instances can be offered. The proposal is a public message pinging the target with Accept/Decline buttons; `executeTrade` re-validates on Accept. Read `src/commands/board.ts` for the button/collector and `src/commands/drop.ts` for the select pattern.)
```ts
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { executeTrade, sharedLocation } from '../world/trading.js';
import type { TradeItem } from '../types.js';
import type { Command } from '../types.js';

const trade: Command = {
  data: new SlashCommandBuilder().setName('trade').setDescription('Propose a barter to someone at your location.')
    .addUserOption((o) => o.setName('with').setDescription('Who to trade with').setRequired(true))
    .addStringOption((o) => o.setName('want-item').setDescription('Item id you want in return').setRequired(true))
    .addIntegerOption((o) => o.setName('want-qty').setDescription('How many you want').setRequired(true))
    .addIntegerOption((o) => o.setName('offer-qty').setDescription('Quantity to offer (for a stack; default 1)')),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const target = interaction.options.getUser('with', true);
    const wantItem = interaction.options.getString('want-item', true);
    const wantQty = interaction.options.getInteger('want-qty', true);
    const offerQty = interaction.options.getInteger('offer-qty') ?? 1;

    if (!sharedLocation(db, userId, target.id)) {
      await interaction.reply({ content: 'You must both be active and at the same location.', ephemeral: true });
      return;
    }
    if (wantQty <= 0 || offerQty <= 0) {
      await interaction.reply({ content: 'Quantities must be positive.', ephemeral: true });
      return;
    }
    if (!getItemDef(db, wantItem)) {
      await interaction.reply({ content: `No such item "${wantItem}".`, ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'You have nothing to offer.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('trade:offer').setPlaceholder('Offer what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: 'Choose the item you offer:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const offer = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!offer) {
      await interaction.editReply({ content: 'Trade cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    await offer.deferUpdate();
    const [kind, ref] = offer.values[0].split(':');
    const give: TradeItem = kind === 'instance' ? { kind: 'instance', instanceId: Number(ref) } : { kind: 'stack', itemId: ref, qty: offerQty };
    const want: TradeItem = { kind: 'stack', itemId: wantItem, qty: wantQty };
    const giveLabel = kind === 'instance' ? (getItemDef(db, instances.find((i) => i.instanceId === Number(ref))?.itemId ?? '')?.name ?? 'a unique item') : `${offerQty}× ${getItemDef(db, ref)?.name ?? ref}`;
    const wantLabel = `${wantQty}× ${getItemDef(db, wantItem)?.name ?? wantItem}`;
    await interaction.editReply({ content: 'Proposal sent.', components: [] });

    const accept = new ButtonBuilder().setCustomId('trade:accept').setLabel('Accept').setStyle(ButtonStyle.Success);
    const decline = new ButtonBuilder().setCustomId('trade:decline').setLabel('Decline').setStyle(ButtonStyle.Danger);
    const proposal = await interaction.followUp({
      content: `${target}, ${interaction.user} offers **${giveLabel}** for your **${wantLabel}**. Accept?`,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(accept, decline)],
      ephemeral: false, // MUST be public so the target can see and click the buttons
    });
    const decision = await proposal.awaitMessageComponent({ componentType: ComponentType.Button, time: 120_000, filter: (i) => i.user.id === target.id }).catch(() => null);
    if (!decision) {
      await proposal.edit({ content: 'The trade offer expired.', components: [] }).catch(() => {});
      return;
    }
    if (decision.customId === 'trade:decline') {
      await decision.update({ content: `${target} declined the trade.`, components: [] });
      return;
    }
    const result = executeTrade(db, userId, target.id, [give], [want], Date.now());
    await decision.update({ content: result.ok ? `Trade complete: ${interaction.user} ↔ ${target}.` : `Trade failed: ${result.reason}`, components: [] });
  },
};

export default trade;
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (If the `Command.execute` interaction type needs an explicit type, match the type used by `src/commands/drop.ts`.)

- [ ] **Step 3: Commit**

```bash
git add src/commands/trade.ts
git commit -m "feat: add /trade propose-accept command"
```

---

### Task 8: `/steal` command

**Files:**
- Create: `src/commands/steal.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `getItemDef`, `attemptSteal`, `stealItem`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/steal`.

- [ ] **Step 1: Implement `src/commands/steal.ts`**

(`attemptSteal` is called with `Date.now()` and `Math.random`; on success reveal the victim's inventory and `stealItem` the pick (silent to victim); on caught post a PUBLIC message in the channel. Mirror `drop.ts` for the select/collector.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { attemptSteal, stealItem } from '../world/trading.js';
import type { Command } from '../types.js';

const steal: Command = {
  data: new SlashCommandBuilder().setName('steal').setDescription('Attempt to steal from someone at your location.')
    .addUserOption((o) => o.setName('from').setDescription('Who to steal from').setRequired(true)),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const victim = interaction.options.getUser('from', true);
    const outcome = attemptSteal(db, userId, victim.id, Date.now(), Math.random);

    if (outcome.outcome === 'rejected') {
      await interaction.reply({ content: outcome.reason, ephemeral: true });
      return;
    }
    if (outcome.outcome === 'empty') {
      await interaction.reply({ content: 'They have nothing worth taking.', ephemeral: true });
      return;
    }
    if (outcome.outcome === 'caught') {
      await interaction.reply({ content: 'You were caught in the act!', ephemeral: true });
      const player = getPlayer(db, userId);
      if (player?.current_location_id) {
        const channel = await interaction.client.channels.fetch(player.current_location_id).catch(() => null);
        if (channel && 'isSendable' in channel && channel.isSendable()) {
          await channel.send(`⚠️ ${interaction.user} is caught trying to rob ${victim}!`).catch(() => {});
        }
      }
      return;
    }

    // success — peek then pick
    const { stacks, instances } = holderContents(db, { type: 'player', id: victim.id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'Their pockets turned out empty.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('steal:item').setPlaceholder('Take what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: `You slip a hand into ${victim}'s belongings — take what?`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? stealItem(db, userId, victim.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
        : stealItem(db, userId, victim.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
      const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
      await interaction.editReply({ content: result.ok ? `You lift ${name}.` : `It slips away: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'You think better of it (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default steal;
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass.

- [ ] **Step 3: Commit**

```bash
git add src/commands/steal.ts
git commit -m "feat: add /steal command"
```

---

### Task 9: GM steal tuning + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `setStealChance`, `setStealCooldownSeconds` (config).

- [ ] **Step 1: Add the `steal` group to the `/gm` builder in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first to match the group/dispatch/reply style. Add the group:
```ts
    .addSubcommandGroup((g) =>
      g.setName('steal').setDescription('Theft tuning')
        .addSubcommand((s) => s.setName('chance').setDescription('Set base steal success chance (0..1)')
          .addNumberOption((o) => o.setName('value').setDescription('0.0 - 1.0').setRequired(true)))
        .addSubcommand((s) => s.setName('cooldown').setDescription('Set per-thief cooldown seconds')
          .addIntegerOption((o) => o.setName('seconds').setDescription('Cooldown seconds').setRequired(true))))
```

- [ ] **Step 2: Add the dispatch branch in `src/commands/gm.ts`**

Add imports (merge): `import { setStealChance, setStealCooldownSeconds } from '../db/repositories/config.js';` (merge into the existing config import line). Add the branch alongside the other `else if (group === ...)` blocks, following the file's `message` pattern:
```ts
    } else if (group === 'steal') {
      if (sub === 'chance') {
        const value = interaction.options.getNumber('value', true);
        if (value < 0 || value > 1 || Number.isNaN(value)) {
          message = 'Chance must be between 0 and 1.';
        } else {
          setStealChance(db, value);
          message = `Steal chance set to ${value}.`;
        }
      } else {
        setStealCooldownSeconds(db, interaction.options.getInteger('seconds', true));
        message = 'Steal cooldown updated.';
      }
    }
```

- [ ] **Step 3: Update `README.md`** — add a "Transfer, Trade & Theft (Phase 3C)" section consistent with the existing per-phase sections:

```markdown
### Transfer, Trade & Theft (Phase 3C)

When you're in the same place as another player you can move items between you. `/give`
hands someone one of your items outright. `/trade` proposes a barter — you offer an item
and name what you want in return; they get an Accept/Decline prompt, and the swap only
happens (atomically) if both of you still hold the goods. `/steal` is a gamble: it may
succeed (you get to rifle through their belongings and take one thing) or you get **caught**
— a public scene that marks you for the future law system. Caught or not, you can't try
again until your cooldown passes.

**GM setup:** `/gm steal chance:<0..1>` sets the base success rate (default 0.5);
`/gm steal cooldown seconds:<n>` sets the per-thief cooldown (default 300). Provenance of
unique items (`given`/`traded`/`stolen`) is recorded in their history.
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm steal tuning and document transfer/trade/theft"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/give`, `/trade`, `/steal`, and the new
`/gm steal` subcommands with Discord.

## Phase 3C acceptance

- `/give` moves one item to a co-located player (stacks and unique instances), `given` history.
- `/trade` proposes a barter; Accept performs an atomic swap re-validated at that moment;
  failure (a side no longer holds the goods, or not co-located) moves nothing; `traded` history.
- `/steal` rolls server-side: success reveals the victim's inventory and takes one item
  silently (`stolen` history); caught is public and recorded in `theft_log` (the Phase 4
  wanted seam); a cooldown blocks rapid retries.
- GM can tune `steal_chance` / `steal_cooldown_seconds`.
- All transfer/steal logic is deterministic (injected `now`/`rng`) and unit-tested against
  in-memory SQLite; commands are thin adapters. No new timers; restart abandons in-flight
  proposals with nothing moved.
```
