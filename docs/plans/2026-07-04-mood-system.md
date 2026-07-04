# Mood System — Implementation Plan (Phase 3 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every character four sticky mood bars (Happiness, Energy, Comfort, Sociability) that food/drink and a `/play` action move, that show on the character sheet, and that mechanically nudge the MUD loop (hunt success and mining haul).

**Architecture:** Mood is pure-core: a `player_mood` table (lazy-default 50) and a `consumable_effects` table, a `src/world/mood.ts` module (`getMood`/`adjustMood`/`moodFactorFor`/`consumeForMood`/`playAction`), and a thin repo. A `moodFactorFor(db,userId)` in [0.85, 1.15] (from Happiness+Energy) multiplies into `resolveEncounter`'s effective success and `mining`'s haul — mirroring how the weather `combat_modifier`/`loot_modifier` already fold in. At the default mood of 50 the factor is exactly 1.0, so existing encounter/mining tests are unaffected. Comfort and Sociability are moved and displayed but do NOT feed the factor yet (interaction/economy influence is deferred flavor). Discord adapters (`/eat`, `/drink`, `/play`, sheet field, `/gm item consumable`) are thin.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

**Source spec:** `docs/specs/2026-07-04-stellarmeshed-living-world-design.md` §3.

## Global Constraints

- ESM + NodeNext: every relative import includes the `.js` extension.
- Pure-core layering: `src/world/` and `src/db/` MUST NOT import `discord.js`; `now()`/`rng()` injected.
- Mood bars are integers clamped to **[0, 100]**; default **50** each (lazy — no row until first change).
- Mood is **sticky**: it changes ONLY on actions/events (consume, `/play`, and any future event). No decay tick.
- `moodFactorFor` returns a float clamped to **[0.85, 1.15]**, derived from Happiness and Energy only: `clamp(0.85, 1.15, 1 + ((happiness + energy)/2 − 50) × 0.003)`. At 50/50 → exactly 1.0.
- The mood factor multiplies into exactly two places: encounter **effective success** and mining **haul**. It does NOT touch encounter loot quantity, shop prices, theft, or trade this phase.
- After each task: `npm test`, `npm run build`, `npm run lint` — all green/clean before commit.

---

## File map

- Modify `src/db/schema.ts` — `player_mood` + `consumable_effects` tables.
- Modify `src/types.ts` — `MoodRow`, `Mood`, `ConsumableEffectRow`; add `mood` to `CharacterSheet`.
- Create `src/db/repositories/mood.ts` — mood + consumable-effects DB access.
- Modify `src/db/repositories/config.ts` — `play_cooldown_seconds` (default 300).
- Create `src/world/mood.ts` — `getMood`, `adjustMood`, `moodFactorFor`, `consumeForMood`, `playAction`, `PLAY_ACTIVITIES`.
- Modify `src/world/encounters.ts` — fold `moodFactorFor` into effective success.
- Modify `src/world/mining.ts` — fold `moodFactorFor` into haul.
- Modify `src/world/character.ts` — add `mood` to the sheet.
- Modify `src/discord/characterSheet.ts` — render a Mood field.
- Modify `src/commands/gm.ts` — `/gm item consumable` sets effects.
- Create `src/commands/eat.ts`, `src/commands/drink.ts`, `src/discord/consumeFlow.ts`.
- Create `src/commands/play.ts`, `src/discord/playFlow.ts`.
- Tests: `src/db/repositories/mood.test.ts`, `src/world/mood.test.ts`, `src/world/encountersMood.test.ts`, `src/world/miningMood.test.ts`, `src/world/character.test.ts`.

---

### Task 1: Schema + types for mood & consumables

**Files:**
- Modify: `src/db/schema.ts` (add two tables), `src/types.ts`
- Test: `src/db/repositories/mood.test.ts` (create)

**Interfaces:**
- Produces tables:
  - `player_mood(user_id TEXT PK, happiness INTEGER=50, energy INTEGER=50, comfort INTEGER=50, sociability INTEGER=50, last_play_at INTEGER=0)`
  - `consumable_effects(item_id TEXT PK, d_happiness INTEGER=0, d_energy INTEGER=0, d_comfort INTEGER=0, d_sociability INTEGER=0)`
- Types: `MoodRow` (all six columns), `Mood = { happiness; energy; comfort; sociability }` (numbers), `ConsumableEffectRow`.

- [ ] **Step 1: Write the failing test**

Create `src/db/repositories/mood.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';

describe('mood schema', () => {
  it('has player_mood defaulting bars to 50 and consumable_effects to 0', () => {
    const db = new Database(':memory:');
    applySchema(db);
    db.prepare("INSERT INTO player_mood (user_id) VALUES ('u1')").run();
    const m = db.prepare("SELECT * FROM player_mood WHERE user_id='u1'").get() as Record<string, number>;
    expect(m.happiness).toBe(50);
    expect(m.energy).toBe(50);
    expect(m.comfort).toBe(50);
    expect(m.sociability).toBe(50);
    expect(m.last_play_at).toBe(0);
    db.prepare("INSERT INTO consumable_effects (item_id) VALUES ('bread')").run();
    const e = db.prepare("SELECT * FROM consumable_effects WHERE item_id='bread'").get() as Record<string, number>;
    expect(e.d_happiness).toBe(0);
    expect(e.d_energy).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/mood.test.ts`
Expected: FAIL — tables don't exist.

- [ ] **Step 3: Add the tables + types**

In `src/db/schema.ts`, add inside the `SCHEMA` string (near the other CREATE TABLEs, e.g. after `presence`):

```sql
CREATE TABLE IF NOT EXISTS player_mood (
  user_id TEXT PRIMARY KEY,
  happiness INTEGER NOT NULL DEFAULT 50,
  energy INTEGER NOT NULL DEFAULT 50,
  comfort INTEGER NOT NULL DEFAULT 50,
  sociability INTEGER NOT NULL DEFAULT 50,
  last_play_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS consumable_effects (
  item_id TEXT PRIMARY KEY,
  d_happiness INTEGER NOT NULL DEFAULT 0,
  d_energy INTEGER NOT NULL DEFAULT 0,
  d_comfort INTEGER NOT NULL DEFAULT 0,
  d_sociability INTEGER NOT NULL DEFAULT 0
);
```

(These are `CREATE TABLE IF NOT EXISTS` in the bootstrap string, so no extra migration guard is needed — they're created on every startup for new and existing DBs.)

In `src/types.ts`, add:

```ts
export interface MoodRow {
  user_id: string;
  happiness: number;
  energy: number;
  comfort: number;
  sociability: number;
  last_play_at: number;
}
export interface Mood {
  happiness: number;
  energy: number;
  comfort: number;
  sociability: number;
}
export interface ConsumableEffectRow {
  item_id: string;
  d_happiness: number;
  d_energy: number;
  d_comfort: number;
  d_sociability: number;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/mood.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/mood.test.ts
git commit -m "feat(mood): player_mood + consumable_effects tables and types"
```

---

### Task 2: Mood repository

**Files:**
- Create: `src/db/repositories/mood.ts`
- Test: `src/db/repositories/mood.test.ts` (append)

**Interfaces:**
- Consumes: `MoodRow`, `Mood`, `ConsumableEffectRow` (Task 1).
- Produces:
  - `getMoodRow(db, userId): MoodRow` — returns the row, or a synthesized all-50 / last_play_at 0 default when absent (does NOT insert).
  - `upsertMood(db, userId, bars: Mood): void` — writes the four bars (insert or update).
  - `getLastPlayAt(db, userId): number` / `setLastPlayAt(db, userId, at): void`.
  - `getConsumableEffect(db, itemId): ConsumableEffectRow | undefined`.
  - `setConsumableEffect(db, itemId, deltas: { d_happiness; d_energy; d_comfort; d_sociability }): void`.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/mood.test.ts`:

```ts
import { getMoodRow, upsertMood, getLastPlayAt, setLastPlayAt, getConsumableEffect, setConsumableEffect } from './mood.js';

describe('mood repository', () => {
  it('defaults an absent mood row to 50s without inserting, and upserts bars', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const d = getMoodRow(db, 'u1');
    expect(d).toMatchObject({ happiness: 50, energy: 50, comfort: 50, sociability: 50, last_play_at: 0 });
    expect(db.prepare('SELECT COUNT(*) c FROM player_mood').get()).toMatchObject({ c: 0 }); // not inserted
    upsertMood(db, 'u1', { happiness: 70, energy: 40, comfort: 85, sociability: 25 });
    expect(getMoodRow(db, 'u1')).toMatchObject({ happiness: 70, energy: 40, comfort: 85, sociability: 25 });
    setLastPlayAt(db, 'u1', 1234);
    expect(getLastPlayAt(db, 'u1')).toBe(1234);
    expect(getMoodRow(db, 'u1').happiness).toBe(70); // last_play update preserves bars
  });

  it('gets/sets consumable effects', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getConsumableEffect(db, 'bread')).toBeUndefined();
    setConsumableEffect(db, 'bread', { d_happiness: 8, d_energy: 3, d_comfort: 0, d_sociability: 0 });
    expect(getConsumableEffect(db, 'bread')).toMatchObject({ d_happiness: 8, d_energy: 3 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/mood.test.ts`
Expected: FAIL — module `./mood.js` not found.

- [ ] **Step 3: Implement**

Create `src/db/repositories/mood.ts`:

```ts
import type { ConsumableEffectRow, Db, Mood, MoodRow } from '../../types.js';

export function getMoodRow(db: Db, userId: string): MoodRow {
  const row = db.prepare('SELECT * FROM player_mood WHERE user_id = ?').get(userId) as MoodRow | undefined;
  return row ?? { user_id: userId, happiness: 50, energy: 50, comfort: 50, sociability: 50, last_play_at: 0 };
}

export function upsertMood(db: Db, userId: string, bars: Mood): void {
  db.prepare(
    `INSERT INTO player_mood (user_id, happiness, energy, comfort, sociability)
     VALUES (@user_id, @happiness, @energy, @comfort, @sociability)
     ON CONFLICT(user_id) DO UPDATE SET
       happiness = excluded.happiness, energy = excluded.energy,
       comfort = excluded.comfort, sociability = excluded.sociability`,
  ).run({ user_id: userId, ...bars });
}

export function getLastPlayAt(db: Db, userId: string): number {
  return getMoodRow(db, userId).last_play_at;
}

export function setLastPlayAt(db: Db, userId: string, at: number): void {
  db.prepare(
    `INSERT INTO player_mood (user_id, last_play_at) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_play_at = excluded.last_play_at`,
  ).run(userId, at);
}

export function getConsumableEffect(db: Db, itemId: string): ConsumableEffectRow | undefined {
  return db.prepare('SELECT * FROM consumable_effects WHERE item_id = ?').get(itemId) as ConsumableEffectRow | undefined;
}

export function setConsumableEffect(
  db: Db,
  itemId: string,
  deltas: { d_happiness: number; d_energy: number; d_comfort: number; d_sociability: number },
): void {
  db.prepare(
    `INSERT INTO consumable_effects (item_id, d_happiness, d_energy, d_comfort, d_sociability)
     VALUES (@item_id, @d_happiness, @d_energy, @d_comfort, @d_sociability)
     ON CONFLICT(item_id) DO UPDATE SET
       d_happiness = excluded.d_happiness, d_energy = excluded.d_energy,
       d_comfort = excluded.d_comfort, d_sociability = excluded.d_sociability`,
  ).run({ item_id: itemId, ...deltas });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/mood.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/mood.ts src/db/repositories/mood.test.ts
git commit -m "feat(mood): mood + consumable-effects repository"
```

---

### Task 3: `mood.ts` core — getMood, adjustMood, moodFactorFor

**Files:**
- Create: `src/world/mood.ts`
- Test: `src/world/mood.test.ts` (create)

**Interfaces:**
- Consumes: `getMoodRow`, `upsertMood` (mood repo).
- Produces:
  - `getMood(db, userId): Mood` — the four bars (lazy-default 50).
  - `adjustMood(db, userId, deltas: Partial<Mood>): Mood` — add deltas, clamp each to [0,100], persist, return the new bars.
  - `moodFactorFor(db, userId): number` — `clamp(0.85, 1.15, 1 + ((happiness + energy)/2 − 50) × 0.003)`.

- [ ] **Step 1: Write the failing test**

Create `src/world/mood.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getMood, adjustMood, moodFactorFor } from './mood.js';

function db0() { const db = new Database(':memory:'); applySchema(db); return db; }

describe('mood core', () => {
  it('defaults to 50s and factor 1.0', () => {
    const db = db0();
    expect(getMood(db, 'u1')).toEqual({ happiness: 50, energy: 50, comfort: 50, sociability: 50 });
    expect(moodFactorFor(db, 'u1')).toBeCloseTo(1.0, 5);
  });

  it('adjusts and clamps to [0,100]', () => {
    const db = db0();
    adjustMood(db, 'u1', { happiness: 30, energy: -70 });
    expect(getMood(db, 'u1')).toMatchObject({ happiness: 80, energy: 0 });
    adjustMood(db, 'u1', { happiness: 100 });
    expect(getMood(db, 'u1').happiness).toBe(100); // clamped
  });

  it('factor spans 0.85..1.15 from happiness+energy', () => {
    const db = db0();
    adjustMood(db, 'u1', { happiness: 50, energy: 50 }); // -> 100/100
    expect(moodFactorFor(db, 'u1')).toBeCloseTo(1.15, 5);
    const db2 = db0();
    adjustMood(db2, 'u2', { happiness: -50, energy: -50 }); // -> 0/0
    expect(moodFactorFor(db2, 'u2')).toBeCloseTo(0.85, 5);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/mood.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `src/world/mood.ts`:

```ts
import { getMoodRow, upsertMood } from '../db/repositories/mood.js';
import type { Db, Mood } from '../types.js';

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function getMood(db: Db, userId: string): Mood {
  const r = getMoodRow(db, userId);
  return { happiness: r.happiness, energy: r.energy, comfort: r.comfort, sociability: r.sociability };
}

export function adjustMood(db: Db, userId: string, deltas: Partial<Mood>): Mood {
  const cur = getMood(db, userId);
  const next: Mood = {
    happiness: clamp(cur.happiness + (deltas.happiness ?? 0), 0, 100),
    energy: clamp(cur.energy + (deltas.energy ?? 0), 0, 100),
    comfort: clamp(cur.comfort + (deltas.comfort ?? 0), 0, 100),
    sociability: clamp(cur.sociability + (deltas.sociability ?? 0), 0, 100),
  };
  upsertMood(db, userId, next);
  return next;
}

/** MUD multiplier in [0.85, 1.15] from Happiness + Energy (Comfort/Sociability are flavor only for now). */
export function moodFactorFor(db: Db, userId: string): number {
  const { happiness, energy } = getMood(db, userId);
  return clamp(1 + ((happiness + energy) / 2 - 50) * 0.003, 0.85, 1.15);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/mood.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/mood.ts src/world/mood.test.ts
git commit -m "feat(mood): getMood/adjustMood/moodFactorFor core"
```

---

### Task 4: `consumeForMood` (eat/drink core)

**Files:**
- Modify: `src/world/mood.ts`
- Test: `src/world/mood.test.ts` (append)

**Interfaces:**
- Consumes: `takeItem`, `holderContents` (inventory); `getConsumableEffect` (mood repo); `adjustMood`.
- Produces: `consumeForMood(db, userId, itemId): { ok: boolean; reason?: string; applied?: Partial<Mood> }` — rejects if the player doesn't hold the item or it has no `consumable_effects`; otherwise `takeItem(..., 1)`, applies the deltas via `adjustMood`, returns the applied deltas.

- [ ] **Step 1: Write the failing test**

Append to `src/world/mood.test.ts`:

```ts
import { consumeForMood } from './mood.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { setConsumableEffect } from '../db/repositories/mood.js';
import { getStack } from '../db/repositories/inventoryStacks.js';

describe('consumeForMood', () => {
  it('rejects an item the player does not hold', () => {
    const db = db0();
    defineItem(db, { id: 'ale', name: 'Ale', description: '', rarity: 'common', value: 1, kind: 'drink', is_unique: 0, max_stack: 99 });
    setConsumableEffect(db, 'ale', { d_happiness: 6, d_energy: -5, d_comfort: 0, d_sociability: 0 });
    expect(consumeForMood(db, 'u1', 'ale').ok).toBe(false);
  });

  it('rejects a non-consumable item', () => {
    const db = db0();
    defineItem(db, { id: 'rock', name: 'Rock', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 99 });
    giveItem(db, { type: 'player', id: 'u1' }, 'rock', 1, 0);
    expect(consumeForMood(db, 'u1', 'rock').ok).toBe(false);
  });

  it('consumes one and applies the effect', () => {
    const db = db0();
    defineItem(db, { id: 'ale', name: 'Ale', description: '', rarity: 'common', value: 1, kind: 'drink', is_unique: 0, max_stack: 99 });
    setConsumableEffect(db, 'ale', { d_happiness: 6, d_energy: -5, d_comfort: 0, d_sociability: 0 });
    giveItem(db, { type: 'player', id: 'u1' }, 'ale', 2, 0);
    const r = consumeForMood(db, 'u1', 'ale');
    expect(r.ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ale')?.quantity).toBe(1); // consumed one
    expect(getMood(db, 'u1')).toMatchObject({ happiness: 56, energy: 45 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/mood.test.ts`
Expected: FAIL — `consumeForMood` not exported.

- [ ] **Step 3: Implement**

Append to `src/world/mood.ts`:

```ts
import { holderContents, takeItem } from './inventory.js';
import { getConsumableEffect } from '../db/repositories/mood.js';

export function consumeForMood(
  db: Db,
  userId: string,
  itemId: string,
): { ok: boolean; reason?: string; applied?: Partial<Mood> } {
  const effect = getConsumableEffect(db, itemId);
  if (!effect) return { ok: false, reason: "You can't consume that." };
  const holds = holderContents(db, { type: 'player', id: userId }).stacks.some((s) => s.itemId === itemId);
  if (!holds) return { ok: false, reason: "You don't have that." };
  const taken = takeItem(db, { type: 'player', id: userId }, itemId, 1);
  if (!taken.ok) return { ok: false, reason: taken.reason ?? "You don't have that." };
  const applied: Partial<Mood> = {
    happiness: effect.d_happiness, energy: effect.d_energy,
    comfort: effect.d_comfort, sociability: effect.d_sociability,
  };
  adjustMood(db, userId, applied);
  return { ok: true, applied };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/mood.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/world/mood.ts src/world/mood.test.ts
git commit -m "feat(mood): consumeForMood (eat/drink core)"
```

---

### Task 5: `playAction` (play core) + cooldown config

**Files:**
- Modify: `src/world/mood.ts`, `src/db/repositories/config.ts`
- Test: `src/world/mood.test.ts` (append)

**Interfaces:**
- Consumes: `getLastPlayAt`, `setLastPlayAt` (mood repo); `adjustMood`; `getPlayCooldownSeconds` (config).
- Produces:
  - config `getPlayCooldownSeconds(db): number` (default 300) / `setPlayCooldownSeconds`.
  - `PLAY_ACTIVITIES: Record<'rest'|'socialize'|'game', Partial<Mood>>` — the three activities and their bar deltas.
  - `playAction(db, userId, activity, now): { ok: boolean; reason?: string; applied?: Partial<Mood>; retryAfter?: number }` — enforces the cooldown (reject with `retryAfter` seconds if too soon), else applies the activity deltas, sets `last_play_at = now`.

- [ ] **Step 1: Write the failing test**

Append to `src/world/mood.test.ts`:

```ts
import { playAction, PLAY_ACTIVITIES } from './mood.js';

describe('playAction', () => {
  it('applies an activity and then enforces the cooldown', () => {
    const db = db0();
    const r = playAction(db, 'u1', 'game', 0);
    expect(r.ok).toBe(true);
    expect(r.applied).toEqual(PLAY_ACTIVITIES.game);
    // immediately again -> cooldown (default 300s)
    const r2 = playAction(db, 'u1', 'game', 1000);
    expect(r2.ok).toBe(false);
    expect(r2.retryAfter).toBeGreaterThan(0);
    // after cooldown -> ok
    expect(playAction(db, 'u1', 'game', 301_000).ok).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/mood.test.ts`
Expected: FAIL — `playAction`/`PLAY_ACTIVITIES` not exported.

- [ ] **Step 3: Implement**

Append to `src/db/repositories/config.ts`:

```ts
export function getPlayCooldownSeconds(db: Db): number {
  const v = getConfig(db, 'play_cooldown_seconds');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 300;
}
export function setPlayCooldownSeconds(db: Db, seconds: number): void {
  setConfig(db, 'play_cooldown_seconds', String(seconds));
}
```

Append to `src/world/mood.ts`:

```ts
import { getLastPlayAt, setLastPlayAt } from '../db/repositories/mood.js';
import { getPlayCooldownSeconds } from '../db/repositories/config.js';

export const PLAY_ACTIVITIES: Record<'rest' | 'socialize' | 'game', Partial<Mood>> = {
  rest: { energy: 15, comfort: 10, sociability: -5 },
  socialize: { sociability: 15, happiness: 10, energy: -5 },
  game: { happiness: 15, energy: 5 },
};

export function playAction(
  db: Db,
  userId: string,
  activity: 'rest' | 'socialize' | 'game',
  now: number,
): { ok: boolean; reason?: string; applied?: Partial<Mood>; retryAfter?: number } {
  const cooldownMs = getPlayCooldownSeconds(db) * 1000;
  const last = getLastPlayAt(db, userId);
  const elapsed = now - last;
  if (last > 0 && elapsed < cooldownMs) {
    return { ok: false, reason: 'You need a moment before playing again.', retryAfter: Math.ceil((cooldownMs - elapsed) / 1000) };
  }
  const applied = PLAY_ACTIVITIES[activity];
  adjustMood(db, userId, applied);
  setLastPlayAt(db, userId, now);
  return { ok: true, applied };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/mood.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/world/mood.ts src/db/repositories/config.ts src/world/mood.test.ts
git commit -m "feat(mood): playAction with cooldown + play activities"
```

---

### Task 6: Fold the mood factor into the MUD loop

**Files:**
- Modify: `src/world/encounters.ts` (effective success at ~line 56), `src/world/mining.ts` (haul at ~line 88)
- Test: `src/world/encountersMood.test.ts` (create), `src/world/miningMood.test.ts` (create)

**Interfaces:**
- Consumes: `moodFactorFor` (mood core).
- Produces: no signature changes. `resolveEncounter`'s effective success becomes `min(1, (success_chance / combatMod) × moodFactorFor(db,userId))`. `mining`'s haul becomes `floor(accrued × weatherMod × moodFactorFor(db,userId))`.

Because the default mood factor is 1.0, existing `encounters*.test.ts` / `mining*.test.ts` expectations are unchanged. New tests here set mood high/low and assert the shift.

- [ ] **Step 1: Write the failing tests**

Create `src/world/encountersMood.test.ts` — build a world with an encounter whose `success_chance` is 0.5 in clear weather, a player standing at its location with a spawn available; with a deterministic `rng` that returns a value between the low-mood and high-mood thresholds, assert that a HIGH-mood player (factor 1.15 → effective 0.575) wins while a LOW-mood player (factor 0.85 → effective 0.425) escapes, for an `rng()` fixed at e.g. 0.5. (Model the fixture on the existing `src/world/encounters*.test.ts` setup — reuse its biome/encounter/spawn seeding helpers; import `adjustMood` to set the two players' Happiness+Energy to 100/100 and 0/0 respectively.)

Create `src/world/miningMood.test.ts` — seed a biome resource + node so a session accrues a known `accrued`; complete the session with default mood and record the haul; then with Happiness+Energy at 100 and assert the haul is `floor(accrued × 1.15)` (strictly greater for a large enough accrued). Model on `src/world/mining*.test.ts`.

Both tests: write concrete assertions with exact expected integers derived from the fixture numbers you choose. (The implementer must read the existing encounter/mining test files to reuse their seeding helpers and pick fixture numbers that make the factor's effect land on a clean integer boundary.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/world/encountersMood.test.ts src/world/miningMood.test.ts`
Expected: FAIL — mood factor not yet applied (high/low mood produce identical outcomes).

- [ ] **Step 3: Apply the factor**

In `src/world/encounters.ts`, import `moodFactorFor` from `'./mood.js'`. At the effective-success line (currently `const effSuccess = Math.min(1, enc.success_chance / combatMod);`), change to:

```ts
const effSuccess = Math.min(1, (enc.success_chance / combatMod) * moodFactorFor(db, userId));
```

In `src/world/mining.ts`, import `moodFactorFor` from `'./mood.js'`. At the haul line (currently `deposited = Math.floor(accrued * mod);`), change to:

```ts
deposited = Math.floor(accrued * mod * moodFactorFor(db, userId));
```

(`userId` is in scope in both functions per the integration map. Do NOT change any other line.)

- [ ] **Step 4: Run the new tests, then the full suite**

Run: `npx vitest run src/world/encountersMood.test.ts src/world/miningMood.test.ts`
Expected: PASS.
Run: `npm test`
Expected: all green — existing encounter/mining tests still pass because default mood → factor 1.0. If any existing test drifts, it means a fixture player had non-default mood (they can't — no test sets mood before this phase), so investigate rather than weaken.

- [ ] **Step 5: Commit**

```bash
git add src/world/encounters.ts src/world/mining.ts src/world/encountersMood.test.ts src/world/miningMood.test.ts
git commit -m "feat(mood): mood factor nudges hunt success and mining haul"
```

---

### Task 7: Show mood on the character sheet

**Files:**
- Modify: `src/world/character.ts` (`buildCharacterSheet`), `src/types.ts` (`CharacterSheet`), `src/discord/characterSheet.ts` (`characterEmbed`)
- Test: `src/world/character.test.ts` (append)

**Interfaces:**
- Consumes: `getMood` (mood core).
- Produces: `CharacterSheet` gains `mood: Mood`; `buildCharacterSheet` fills it via `getMood`; `characterEmbed` renders a `Mood` field.

- [ ] **Step 1: Write the failing test**

Append to `src/world/character.test.ts`:

```ts
import { adjustMood } from './mood.js';

describe('character sheet mood', () => {
  it('includes the mood bars', () => {
    const db = setup(); // existing helper in this file (creates u1 at a location)
    adjustMood(db, 'u1', { happiness: 20 }); // 70
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet.mood).toMatchObject({ happiness: 70, energy: 50, comfort: 50, sociability: 50 });
  });
});
```

(If the existing `character.test.ts` `setup()` helper isn't named exactly that, use whatever fixture the file already defines to create an active `u1`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/character.test.ts`
Expected: FAIL — `sheet.mood` is undefined.

- [ ] **Step 3: Implement**

In `src/types.ts`, add `mood: Mood;` to the `CharacterSheet` interface (import already has `Mood` in the file since Task 1 added it).

In `src/world/character.ts`, import `getMood` from `'./mood.js'` and add `mood: getMood(db, userId),` to the object returned by `buildCharacterSheet`.

In `src/discord/characterSheet.ts`, add a Mood field to the embed's `addFields(...)` (place it before or after Credits):

```ts
{ name: 'Mood', value: `😊 ${sheet.mood.happiness}  ⚡ ${sheet.mood.energy}  🛋 ${sheet.mood.comfort}  💬 ${sheet.mood.sociability}`, inline: false },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/character.test.ts`
Expected: PASS. Then `npm test` — all green. Then `npm run build && npm run lint` — clean.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/world/character.ts src/discord/characterSheet.ts src/world/character.test.ts
git commit -m "feat(mood): show mood bars on the character sheet"
```

---

### Task 8: `/gm item consumable` sets consumable effects

**Files:**
- Modify: `src/commands/gm.ts`

**Interfaces:**
- Consumes: `setConsumableEffect` (mood repo).
- Produces: `/gm item consumable item:<id> happiness:<int?> energy:<int?> comfort:<int?> sociability:<int?>` writes the item's `consumable_effects` row.

Adapter task — verify via build/lint + suite green.

- [ ] **Step 1: Add the subcommand + handler**

In `src/commands/gm.ts`, inside the existing `item` subcommand group, add:

```ts
        .addSubcommand((s) => s.setName('consumable').setDescription("Set an item's food/drink mood effect")
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('happiness').setDescription('Δ happiness'))
          .addIntegerOption((o) => o.setName('energy').setDescription('Δ energy'))
          .addIntegerOption((o) => o.setName('comfort').setDescription('Δ comfort'))
          .addIntegerOption((o) => o.setName('sociability').setDescription('Δ sociability')))
```

In the `group === 'item'` handler branch, add a `sub === 'consumable'` case:

```ts
      if (sub === 'consumable') {
        const itemId = interaction.options.getString('item', true);
        setConsumableEffect(db, itemId, {
          d_happiness: interaction.options.getInteger('happiness') ?? 0,
          d_energy: interaction.options.getInteger('energy') ?? 0,
          d_comfort: interaction.options.getInteger('comfort') ?? 0,
          d_sociability: interaction.options.getInteger('sociability') ?? 0,
        });
        await interaction.editReply({ content: `Set consumable effect for ${itemId}.` });
        return;
      }
```

Add the import: `import { setConsumableEffect } from '../db/repositories/mood.js';`

- [ ] **Step 2: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Confirm `/gm item` still has ≤ 25 subcommands after adding this one.

- [ ] **Step 3: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(mood): /gm item consumable sets food/drink effects"
```

---

### Task 9: `/eat` and `/drink` commands

**Files:**
- Create: `src/discord/consumeFlow.ts`, `src/commands/eat.ts`, `src/commands/drink.ts`
- Modify: `src/events/interactionCreate.ts` (autocomplete for `eat`/`drink` item names)

**Interfaces:**
- Consumes: `consumeForMood` (mood core); `holderContents` (inventory); item defs for names.
- Produces: `/eat item:<name>` and `/drink item:<name>` consume one and report the mood change. Autocomplete offers the player's held items that have a `consumable_effects` row.

Adapter task — verify via build/lint + suite green + manual.

- [ ] **Step 1: Shared flow** — create `src/discord/consumeFlow.ts` exporting `runConsume(interaction, verb)` where `verb` is `'eat'|'drink'`: `const db = getDb(interaction.guildId!)`; read the `item` option (an item id); call `consumeForMood(db, interaction.user.id, itemId)`; on `!ok` editReply the reason; on ok editReply a line describing the verb + item and the applied deltas (e.g. `You ${verb} the ${name}. (😊+6 ⚡−5)`). Format only the non-zero deltas.

- [ ] **Step 2: Commands** — create `src/commands/eat.ts` and `src/commands/drink.ts`, each a `Command` with a `SlashCommandBuilder` (`.setName('eat')`/`'drink'`, a required string `item` option with `.setAutocomplete(true)`), delegating to `runConsume(interaction, 'eat')` / `'drink'`.

- [ ] **Step 3: Autocomplete** — in `src/events/interactionCreate.ts`, extend the autocomplete block so that for `commandName` `'eat'` or `'drink'`, it offers the player's held items (`holderContents(db, {type:'player', id: interaction.user.id}).stacks`) filtered to those with a `getConsumableEffect(db, itemId)` row, mapped to `{ name: displayName, value: itemId }`, sliced to 25, filtered by the focused substring. (Mirror the existing `register` species autocomplete branch structure.)

- [ ] **Step 4: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: `/gm item define` a food + `/gm item consumable`, `/gm item give` it to yourself, `/eat` it → stack drops by one and the sheet's mood shifts.

- [ ] **Step 5: Commit**

```bash
git add src/discord/consumeFlow.ts src/commands/eat.ts src/commands/drink.ts src/events/interactionCreate.ts
git commit -m "feat(mood): /eat and /drink consume items for mood"
```

---

### Task 10: `/play` command

**Files:**
- Create: `src/discord/playFlow.ts`, `src/commands/play.ts`

**Interfaces:**
- Consumes: `playAction`, `PLAY_ACTIVITIES` (mood core).
- Produces: `/play activity:<rest|socialize|game>` applies the activity (on cooldown) and reports the mood change or the remaining cooldown.

Adapter task — verify via build/lint + suite green + manual.

- [ ] **Step 1: Flow** — create `src/discord/playFlow.ts` exporting `runPlay(interaction)`: `const db = getDb(interaction.guildId!)`; read the required `activity` string option (one of `rest|socialize|game`); call `playAction(db, interaction.user.id, activity, Date.now())`; on `!ok` editReply the reason including `retryAfter` seconds; on ok editReply a flavor line + the non-zero applied deltas.

- [ ] **Step 2: Command** — create `src/commands/play.ts`: a `Command` with `.setName('play')` and a required string `activity` option with three `.addChoices({name:'rest',value:'rest'}, {name:'socialize',value:'socialize'}, {name:'game',value:'game'})`, delegating to `runPlay`.

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: `/play game` raises Happiness/Energy on the sheet; a second immediate `/play` reports the cooldown.

- [ ] **Step 4: Commit**

```bash
git add src/discord/playFlow.ts src/commands/play.ts
git commit -m "feat(mood): /play activities raise mood on a cooldown"
```

---

## Self-review (completed)

- **Spec coverage (§3):** four sticky bars, no decay (Tasks 1–3; nothing schedules a decay tick); mechanical effect on the MUD loop only — hunt success + mining haul (Task 6), Comfort/Sociability excluded from the factor (Task 3 formula uses only Happiness+Energy); consumables via food/drink deltas + `/eat`/`/drink` (Tasks 2,4,8,9); `/play` raises mood on a cooldown (Tasks 5,10); mood shown on the sheet (Task 7). **No gaps.**
- **Deferred per spec:** mood's influence on interactions/economy stays flavor (the factor is not applied to theft/shop/trade); the compact-roster mood display is deferred (it needs a `formatRoster` signature change touching the delicate presence system) — noted here as a small follow-up, not built this phase.
- **No-fallout design:** the mood factor is 1.0 at the default mood, so existing encounter/mining tests need no changes (Task 6 Step 4 calls this out).
- **Type consistency:** `Mood` (Task 1) is used by `adjustMood`/`getMood` (Task 3), `consumeForMood`/`playAction` deltas (Tasks 4,5), and `CharacterSheet.mood` (Task 7). `ConsumableEffectRow` (Task 1) matches `setConsumableEffect`/`getConsumableEffect` (Task 2) and the `/gm item consumable` writer (Task 8).
- **Adapter tasks (8–10)** are Discord glue, gated by build + lint + suite-green + manual walkthroughs.

## Verification (end of phase)

- `npm test` green; `npm run build` + `npm run lint` clean.
- Manual: define a food/drink with `/gm item consumable`, give it, `/eat`/`/drink` shifts the sheet's mood; `/play` shifts mood and enforces the cooldown; a high-Happiness+Energy character hunts/mines measurably better than a low one; mood never decays on its own.
