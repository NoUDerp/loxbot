# Currency Origin & Orass Gambling — Implementation Plan (Phase 4 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add two new ways money is born — an exploit-resistant **engagement drip** (small credits for genuine world actions, hard-capped per rolling window) and **Orass gambling** (`/play coinflip|dice bet:` at GM-flagged gambling locations, ~5% house edge, a win lifts mood) — while restructuring `/play` into a subcommand group so free mood-play and betting live under one command.

**Architecture:** Pure-core: a `player_drip` table + `grantDrip(db,userId,now)` (window + cap + `addBalance`), and a `gambling.ts` module (`resolveGamble(db,userId,game,bet,now,rng)`) that validates active/at-a-gambling-location/can-afford, rolls with an injected `rng`, mutates balance via `addBalance`, and lifts mood on a win. The drip is hooked into the single arrival choke point (`movement.ts#announceArrival`, gated on first-ever discovery) and the mining/hunt completion points. Config carries `house_edge`, the drip knobs, and a `gambling_location_ids` JSON list (mirroring `world_category_ids`). Discord: `/play` becomes a subcommand group (`rest`/`socialize`/`game` free anywhere + `coinflip`/`dice` betting Orass-only), plus `/gm gambling add|remove|list` and `/gm economy` config setters.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

**Source spec:** `docs/specs/2026-07-04-stellarmeshed-living-world-design.md` §4.

## Global Constraints

- ESM + NodeNext: every relative import includes the `.js` extension.
- Pure-core layering: `src/world/` and `src/db/` MUST NOT import `discord.js`; `now`/`rng` injected (never call `Date.now()`/`Math.random()` in core).
- **House edge is config-driven.** For a game with win-probability `pWin`, a win pays `profit = floor(bet × (1 − pWin − edge) / pWin)` and a loss forfeits `bet`. This yields expected value `−edge × bet` for every game. Defaults: coinflip `pWin = 1/2` (→ ×0.9 at edge 0.05), dice = win on a d6 roll of 6, `pWin = 1/6` (→ ×4.7 at edge 0.05).
- **Drip is exploit-resistant by construction:** the arrival drip fires only on a location's **first-ever discovery** (permanent — each location pays at most once, ever), and ALL drips funnel through `grantDrip`, which hard-caps total drip per rolling window. The drip is NEVER tied to message/chat count.
- Gambling is only allowed when the player's `current_location_id` is in `gambling_location_ids`.
- Config numeric shapes: `house_edge` uses the ternary-default shape (like `getStealChance`); the drip integer knobs use the finite-&&-`>= 0` shape (like `getPlayCooldownSeconds`).
- After each task: `npm test`, `npm run build`, `npm run lint` — all green/clean before commit.

---

## File map

- Modify `src/db/repositories/config.ts` — `house_edge`, `drip_amount`, `drip_cap_per_window`, `drip_window_seconds`, `gambling_location_ids` (get/add/remove) + `isGamblingLocation`.
- Modify `src/db/schema.ts` — `player_drip` table. Modify `src/types.ts` — `PlayerDripRow`, `GambleOutcome`.
- Create `src/db/repositories/drip.ts` — `getDripRow`/`upsertDrip`.
- Create `src/world/drip.ts` — `grantDrip(db,userId,now): number`.
- Create `src/world/gambling.ts` — `GAMBLE_GAMES`, `resolveGamble(db,userId,game,bet,now,rng)`.
- Modify `src/world/movement.ts` — drip on first-ever arrival in `announceArrival`.
- Modify `src/world/mining.ts` — drip on a successful `completeSession`.
- Modify `src/world/encounters.ts` — drip on a `'won'` outcome.
- Modify `src/commands/play.ts` + `src/discord/playFlow.ts` — `/play` subcommand group; create `src/discord/gambleFlow.ts`.
- Modify `src/commands/gm.ts` — `/gm gambling add|remove|list`, `/gm economy house-edge|drip`.
- Tests: `src/db/repositories/drip.test.ts`, `src/world/drip.test.ts`, `src/world/gambling.test.ts`, `src/world/dripHooks.test.ts`, `src/db/repositories/config.test.ts`.

---

### Task 1: Economy config keys + gambling-location flag

**Files:**
- Modify: `src/db/repositories/config.ts`
- Test: `src/db/repositories/config.test.ts` (append)

**Interfaces:**
- Produces:
  - `getHouseEdge(db): number` (default 0.05) / `setHouseEdge`.
  - `getDripAmount(db): number` (default 5) / `setDripAmount`; `getDripCapPerWindow(db): number` (default 50) / `setDripCapPerWindow`; `getDripWindowSeconds(db): number` (default 3600) / `setDripWindowSeconds`. All three integer knobs use the finite-&&-`>=0` shape.
  - `getGamblingLocationIds(db): string[]` / `addGamblingLocation(db,id)` / `removeGamblingLocation(db,id)` (JSON list under key `gambling_location_ids`, mirroring `world_category_ids`).
  - `isGamblingLocation(db, locationId: string | null | undefined): boolean` — true iff `locationId` is non-null and in the list.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/config.test.ts`:

```ts
import {
  getHouseEdge, setHouseEdge,
  getDripAmount, setDripAmount, getDripCapPerWindow, setDripCapPerWindow,
  getDripWindowSeconds, setDripWindowSeconds,
  getGamblingLocationIds, addGamblingLocation, removeGamblingLocation, isGamblingLocation,
} from './config.js';

describe('economy config', () => {
  it('defaults and persists the numeric knobs', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getHouseEdge(db)).toBe(0.05);
    expect(getDripAmount(db)).toBe(5);
    expect(getDripCapPerWindow(db)).toBe(50);
    expect(getDripWindowSeconds(db)).toBe(3600);
    setHouseEdge(db, 0.1); setDripAmount(db, 3); setDripCapPerWindow(db, 30); setDripWindowSeconds(db, 600);
    expect(getHouseEdge(db)).toBe(0.1);
    expect(getDripAmount(db)).toBe(3);
    expect(getDripCapPerWindow(db)).toBe(30);
    expect(getDripWindowSeconds(db)).toBe(600);
  });

  it('manages the gambling location list', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getGamblingLocationIds(db)).toEqual([]);
    expect(isGamblingLocation(db, 'orass-hall')).toBe(false);
    addGamblingLocation(db, 'orass-hall');
    addGamblingLocation(db, 'orass-hall'); // dedupe
    expect(getGamblingLocationIds(db)).toEqual(['orass-hall']);
    expect(isGamblingLocation(db, 'orass-hall')).toBe(true);
    expect(isGamblingLocation(db, null)).toBe(false);
    removeGamblingLocation(db, 'orass-hall');
    expect(isGamblingLocation(db, 'orass-hall')).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: FAIL — accessors not exported.

- [ ] **Step 3: Implement**

Append to `src/db/repositories/config.ts`:

```ts
export function getHouseEdge(db: Db): number {
  const v = getConfig(db, 'house_edge');
  return v === undefined ? 0.05 : Number(v);
}
export function setHouseEdge(db: Db, value: number): void {
  setConfig(db, 'house_edge', String(value));
}

function intConfig(db: Db, key: string, def: number): number {
  const v = getConfig(db, key);
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : def;
}
export const getDripAmount = (db: Db) => intConfig(db, 'drip_amount', 5);
export const setDripAmount = (db: Db, v: number) => setConfig(db, 'drip_amount', String(v));
export const getDripCapPerWindow = (db: Db) => intConfig(db, 'drip_cap_per_window', 50);
export const setDripCapPerWindow = (db: Db, v: number) => setConfig(db, 'drip_cap_per_window', String(v));
export const getDripWindowSeconds = (db: Db) => intConfig(db, 'drip_window_seconds', 3600);
export const setDripWindowSeconds = (db: Db, v: number) => setConfig(db, 'drip_window_seconds', String(v));

export function getGamblingLocationIds(db: Db): string[] {
  const raw = getConfig(db, 'gambling_location_ids');
  return raw ? (JSON.parse(raw) as string[]) : [];
}
export function addGamblingLocation(db: Db, id: string): void {
  const set = new Set(getGamblingLocationIds(db));
  set.add(id);
  setConfig(db, 'gambling_location_ids', JSON.stringify([...set]));
}
export function removeGamblingLocation(db: Db, id: string): void {
  const next = getGamblingLocationIds(db).filter((x) => x !== id);
  setConfig(db, 'gambling_location_ids', JSON.stringify(next));
}
export function isGamblingLocation(db: Db, locationId: string | null | undefined): boolean {
  return locationId != null && getGamblingLocationIds(db).includes(locationId);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts
git commit -m "feat(economy): house-edge, drip knobs, and gambling-location config"
```

---

### Task 2: `player_drip` table + drip repo

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/drip.ts`
- Test: `src/db/repositories/drip.test.ts` (create)

**Interfaces:**
- Produces:
  - Table `player_drip(user_id TEXT PK, window_start INTEGER=0, earned INTEGER=0)` (CREATE IF NOT EXISTS in the SCHEMA string).
  - `PlayerDripRow` type.
  - `getDripRow(db, userId): PlayerDripRow` — lazy default `{user_id, window_start:0, earned:0}` when absent (no insert).
  - `upsertDrip(db, userId, windowStart, earned): void`.

- [ ] **Step 1: Write the failing test**

Create `src/db/repositories/drip.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getDripRow, upsertDrip } from './drip.js';

describe('drip repo', () => {
  it('lazy-defaults an absent row and upserts', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getDripRow(db, 'u1')).toMatchObject({ window_start: 0, earned: 0 });
    expect(db.prepare('SELECT COUNT(*) c FROM player_drip').get()).toMatchObject({ c: 0 });
    upsertDrip(db, 'u1', 1000, 20);
    expect(getDripRow(db, 'u1')).toMatchObject({ window_start: 1000, earned: 20 });
    upsertDrip(db, 'u1', 1000, 35);
    expect(getDripRow(db, 'u1').earned).toBe(35);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/drip.test.ts`
Expected: FAIL — table + module missing.

- [ ] **Step 3: Implement**

In `src/db/schema.ts`, add to the `SCHEMA` string (near `player_mood`):

```sql
CREATE TABLE IF NOT EXISTS player_drip (
  user_id TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL DEFAULT 0,
  earned INTEGER NOT NULL DEFAULT 0
);
```

In `src/types.ts`:

```ts
export interface PlayerDripRow { user_id: string; window_start: number; earned: number; }
```

Create `src/db/repositories/drip.ts`:

```ts
import type { Db, PlayerDripRow } from '../../types.js';

export function getDripRow(db: Db, userId: string): PlayerDripRow {
  const row = db.prepare('SELECT * FROM player_drip WHERE user_id = ?').get(userId) as PlayerDripRow | undefined;
  return row ?? { user_id: userId, window_start: 0, earned: 0 };
}

export function upsertDrip(db: Db, userId: string, windowStart: number, earned: number): void {
  db.prepare(
    `INSERT INTO player_drip (user_id, window_start, earned) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET window_start = excluded.window_start, earned = excluded.earned`,
  ).run(userId, windowStart, earned);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/drip.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/drip.ts src/db/repositories/drip.test.ts
git commit -m "feat(economy): player_drip table + repo"
```

---

### Task 3: `grantDrip` core (windowed cap)

**Files:**
- Create: `src/world/drip.ts`
- Test: `src/world/drip.test.ts` (create)

**Interfaces:**
- Consumes: `getDripRow`/`upsertDrip` (drip repo); `getDripAmount`/`getDripCapPerWindow`/`getDripWindowSeconds` (config); `addBalance`/`getBalance` (players).
- Produces: `grantDrip(db, userId, now): number` — grants up to `drip_amount`, but never more than `drip_cap_per_window` total within a rolling `drip_window_seconds` window; resets the window when it has elapsed; credits the granted amount via `addBalance` and returns it (0 if the cap is already reached).

- [ ] **Step 1: Write the failing test**

Create `src/world/drip.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getBalance } from '../db/repositories/players.js';
import { setDripAmount, setDripCapPerWindow, setDripWindowSeconds } from '../db/repositories/config.js';
import { grantDrip } from './drip.js';

function db0() {
  const db = new Database(':memory:');
  applySchema(db);
  setDripAmount(db, 10); setDripCapPerWindow(db, 25); setDripWindowSeconds(db, 100);
  return db;
}

describe('grantDrip', () => {
  it('grants the amount, caps per window, and resets after the window', () => {
    const db = db0();
    expect(grantDrip(db, 'u1', 0)).toBe(10);   // 10 earned
    expect(grantDrip(db, 'u1', 10)).toBe(10);  // 20 earned
    expect(grantDrip(db, 'u1', 20)).toBe(5);   // capped at 25 (only 5 left)
    expect(grantDrip(db, 'u1', 30)).toBe(0);   // cap reached
    expect(getBalance(db, 'u1')).toBe(25);
    // after the window (100s from window_start=0) it resets
    expect(grantDrip(db, 'u1', 100_000)).toBe(10);
    expect(getBalance(db, 'u1')).toBe(35);
  });
});
```

Note: `drip_window_seconds` is in SECONDS but `now` is in ms — so the window in ms is `getDripWindowSeconds(db) * 1000`. The test uses `now` values within/after that ms window accordingly (100s → 100000ms).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/drip.test.ts`
Expected: FAIL — module missing.

- [ ] **Step 3: Implement**

Create `src/world/drip.ts`:

```ts
import { getDripAmount, getDripCapPerWindow, getDripWindowSeconds } from '../db/repositories/config.js';
import { getDripRow, upsertDrip } from '../db/repositories/drip.js';
import { addBalance } from '../db/repositories/players.js';
import type { Db } from '../types.js';

/** Grant a capped engagement drip. Returns the credited amount (0 if the window cap is reached). */
export function grantDrip(db: Db, userId: string, now: number): number {
  const windowMs = getDripWindowSeconds(db) * 1000;
  const cap = getDripCapPerWindow(db);
  const amount = getDripAmount(db);
  const row = getDripRow(db, userId);
  let { window_start: windowStart, earned } = row;
  if (now - windowStart >= windowMs) { windowStart = now; earned = 0; } // window elapsed → reset
  const grant = Math.max(0, Math.min(amount, cap - earned));
  if (grant > 0) {
    addBalance(db, userId, grant);
    earned += grant;
  }
  upsertDrip(db, userId, windowStart, earned);
  return grant;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/drip.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/drip.ts src/world/drip.test.ts
git commit -m "feat(economy): grantDrip with per-window cap"
```

---

### Task 4: Gambling core — `resolveGamble`

**Files:**
- Create: `src/world/gambling.ts`
- Modify: `src/types.ts` (`GambleOutcome`)
- Test: `src/world/gambling.test.ts` (create)

**Interfaces:**
- Consumes: `getPlayer` (players), `isGamblingLocation`/`getHouseEdge` (config), `getBalance`/`addBalance` (players), `adjustMood` (mood).
- Produces:
  - `GAMBLE_GAMES: Record<'coinflip'|'dice', { pWin: number; roll(rng: () => number): { win: boolean; face: number } }>`.
  - `type GambleOutcome = { outcome: 'rejected'; reason: string } | { outcome: 'won'; profit: number; balance: number; face: number } | { outcome: 'lost'; loss: number; balance: number; face: number }` (in `src/types.ts`).
  - `resolveGamble(db, userId, game: 'coinflip'|'dice', bet: number, now: number, rng: () => number): GambleOutcome` — rejects if the player isn't active, isn't at a gambling location, the bet isn't a positive integer, or they can't afford it; otherwise rolls, applies `profit = floor(bet × (1 − pWin − edge)/pWin)` on a win (`addBalance(+profit)` and a mood lift) or `addBalance(−bet)` on a loss.

- [ ] **Step 1: Write the failing test**

Create `src/world/gambling.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, addBalance, getBalance } from '../db/repositories/players.js';
import { addGamblingLocation } from '../db/repositories/config.js';
import { getMood } from './mood.js';
import { resolveGamble } from './gambling.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'V', species: 's', locationId: 'orass', now: 0 });
  addGamblingLocation(db, 'orass');
  addBalance(db, 'u1', 100);
  return db;
}

describe('resolveGamble', () => {
  it('rejects when not at a gambling location', () => {
    const db = setup();
    createPlayer(db, { userId: 'u2', characterName: 'W', species: 's', locationId: 'street', now: 0 });
    addBalance(db, 'u2', 100);
    expect(resolveGamble(db, 'u2', 'coinflip', 50, 0, () => 0).outcome).toBe('rejected');
  });

  it('rejects a non-positive or unaffordable bet', () => {
    const db = setup();
    expect(resolveGamble(db, 'u1', 'coinflip', 0, 0, () => 0).outcome).toBe('rejected');
    expect(resolveGamble(db, 'u1', 'coinflip', 999, 0, () => 0).outcome).toBe('rejected');
  });

  it('coinflip win pays floor(bet × 0.9) at the default 5% edge and lifts mood', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'coinflip', 100, 0, () => 0.1); // < 0.5 → win
    expect(r).toMatchObject({ outcome: 'won', profit: 90 });
    expect(getBalance(db, 'u1')).toBe(190);
    expect(getMood(db, 'u1').happiness).toBeGreaterThan(50); // win lifts mood
  });

  it('coinflip loss forfeits the bet', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'coinflip', 100, 0, () => 0.9); // >= 0.5 → lose
    expect(r).toMatchObject({ outcome: 'lost', loss: 100 });
    expect(getBalance(db, 'u1')).toBe(0);
  });

  it('dice pays floor(bet × 4.7) on a 6', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'dice', 10, 0, () => 0.95); // floor(0.95×6)+1 = 6 → win
    expect(r).toMatchObject({ outcome: 'won', profit: 47 });
    expect(getBalance(db, 'u1')).toBe(57);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/gambling.test.ts`
Expected: FAIL — module missing.

- [ ] **Step 3: Implement**

Add to `src/types.ts`:

```ts
export type GambleOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'won'; profit: number; balance: number; face: number }
  | { outcome: 'lost'; loss: number; balance: number; face: number };
```

Create `src/world/gambling.ts`:

```ts
import { getHouseEdge, isGamblingLocation } from '../db/repositories/config.js';
import { addBalance, getBalance, getPlayer } from '../db/repositories/players.js';
import type { Db, GambleOutcome } from '../types.js';
import { adjustMood } from './mood.js';

export const GAMBLE_GAMES: Record<'coinflip' | 'dice', { pWin: number; roll(rng: () => number): { win: boolean; face: number } }> = {
  coinflip: { pWin: 1 / 2, roll: (rng) => { const r = rng(); return { win: r < 0.5, face: r < 0.5 ? 1 : 0 }; } },
  dice: { pWin: 1 / 6, roll: (rng) => { const face = Math.floor(rng() * 6) + 1; return { win: face === 6, face }; } },
};

export function resolveGamble(
  db: Db, userId: string, game: 'coinflip' | 'dice', bet: number, now: number, rng: () => number,
): GambleOutcome {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return { outcome: 'rejected', reason: 'You have no active character.' };
  if (!isGamblingLocation(db, player.current_location_id)) return { outcome: 'rejected', reason: 'There is nowhere to gamble here.' };
  if (!Number.isInteger(bet) || bet <= 0) return { outcome: 'rejected', reason: 'Bet must be a positive whole number.' };
  if (getBalance(db, userId) < bet) return { outcome: 'rejected', reason: 'You cannot afford that bet.' };

  const spec = GAMBLE_GAMES[game];
  const edge = getHouseEdge(db);
  const { win, face } = spec.roll(rng);
  if (win) {
    const profit = Math.floor(bet * ((1 - spec.pWin - edge) / spec.pWin));
    addBalance(db, userId, profit);
    adjustMood(db, userId, { happiness: 6 });
    return { outcome: 'won', profit, balance: getBalance(db, userId), face };
  }
  addBalance(db, userId, -bet);
  return { outcome: 'lost', loss: bet, balance: getBalance(db, userId), face };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/gambling.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/world/gambling.ts src/world/gambling.test.ts
git commit -m "feat(economy): resolveGamble (coinflip/dice, config-driven edge)"
```

---

### Task 5: Wire the drip into arrival, mining & hunting

**Files:**
- Modify: `src/world/movement.ts` (`announceArrival`), `src/world/mining.ts` (`completeSession` path), `src/world/encounters.ts` (`'won'` outcome)
- Test: `src/world/dripHooks.test.ts` (create)

**Interfaces:**
- Consumes: `grantDrip` (drip core); `hasDiscovery` (playerDiscoveries repo).
- Produces: no signature changes. A drip is granted (a) on arriving at a location NOT already discovered, (b) on a mining/gather session that deposits > 0, (c) on a won encounter.

- [ ] **Step 1: Write the failing test**

Create `src/world/dripHooks.test.ts`. Because at the default `drip_amount` (5) each hook grants credits, drive each hook and assert the player's balance increased by the drip:
- **Arrival:** set up two linked locations + a player; move (or call the arrival path) to a NOT-yet-discovered location and assert balance rose by `drip_amount`; move back to a place already discovered and assert NO further drip from that arrival. Model the movement setup on `src/world/movement.test.ts` / graph tests (use `upsertEdge` to link, and `beginTransit`/`completeTransit` with a `MovementDeps` stub).
- **Mining:** seed a resource + node, `startSession`, `completeSession` with a haul > 0, assert balance rose by `drip_amount` (over and above the sale value — the drip is separate from selling; here just assert the balance delta includes the drip). Model on `src/world/miningSettle.test.ts`.
- **Hunt:** force a won encounter (fixed rng, mood default) and assert the drip was granted. Model on `src/world/resolveEncounter.test.ts`.

Write concrete assertions with the exact `drip_amount` you set in the fixture (set it explicitly via `setDripAmount(db, N)` so the number is known). Confirm the FIRST arrival at a new location grants exactly `N` and a repeat arrival grants 0.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/world/dripHooks.test.ts`
Expected: FAIL — no drip is granted yet.

- [ ] **Step 3: Implement the hooks**

In `src/world/movement.ts`, import `grantDrip` from `'./drip.js'` and `hasDiscovery` from `'../db/repositories/playerDiscoveries.js'`. In `announceArrival(deps, userId, toId)`, BEFORE the existing `recordDiscovery(db, userId, toId, deps.now())` call, capture whether this is a new place and grant afterward:

```ts
  const firstVisit = !hasDiscovery(db, userId, toId);
  try {
    recordDiscovery(db, userId, toId, deps.now());
  } catch (error) {
    console.error('recordDiscovery (arrival) failed:', error);
  }
  if (firstVisit) grantDrip(db, userId, deps.now());
```

(Replace the existing `recordDiscovery` try/catch block with this version — keep the rest of `announceArrival` unchanged.)

In `src/world/mining.ts`, import `grantDrip`. In `completeSession` (or `settleAndDeposit`), after a deposit with `deposited > 0`, add `grantDrip(db, userId, now)`. Ensure `cancelSession` does NOT grant a drip (only natural completion) — if both share `settleAndDeposit`, grant in `completeSession` after the settle returns `deposited > 0`, not inside the shared helper.

In `src/world/encounters.ts`, import `grantDrip`. On the `'won'` path (right where the `'won'` outcome is built, after loot is applied), add `grantDrip(db, userId, now)`.

- [ ] **Step 4: Run the new tests, then the full suite**

Run: `npx vitest run src/world/dripHooks.test.ts`
Expected: PASS.
Run: `npm test`
Expected: all green. Existing movement/mining/encounter tests should still pass — the drip only ADDS balance; if a prior test asserted an EXACT balance after mining/hunting/moving, it will now include the drip. If any such test fails, update it to account for the drip (do NOT weaken it — add the expected `drip_amount` to the expected balance), and note it in your report.

- [ ] **Step 5: Commit**

```bash
git add src/world/movement.ts src/world/mining.ts src/world/encounters.ts src/world/dripHooks.test.ts
git commit -m "feat(economy): engagement drip on first arrival, mining, and hunting"
```

---

### Task 6: `/play` subcommand group + `/play coinflip|dice`

**Files:**
- Modify: `src/commands/play.ts`, `src/discord/playFlow.ts`
- Create: `src/discord/gambleFlow.ts`

**Interfaces:**
- Consumes: `playAction` (mood), `resolveGamble` (gambling), `getDb`.
- Produces: `/play` becomes a subcommand group — `rest`/`socialize`/`game` (no options, free, anywhere) and `coinflip`/`dice` (a required integer `bet`, Orass-only). No behavior change for the mood subcommands.

Adapter task — verify via build/lint + full-suite green + manual.

- [ ] **Step 1: Restructure the command** — in `src/commands/play.ts`, replace the single `activity` string option with five subcommands:

```ts
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Pass the time — or take a gamble on Orass.')
    .addSubcommand((s) => s.setName('rest').setDescription('Rest to recover energy and comfort'))
    .addSubcommand((s) => s.setName('socialize').setDescription('Socialize to lift sociability and spirits'))
    .addSubcommand((s) => s.setName('game').setDescription('Play a game to lift your spirits'))
    .addSubcommand((s) => s.setName('coinflip').setDescription('Flip a coin for credits (Orass only)')
      .addIntegerOption((o) => o.setName('bet').setDescription('Credits to wager').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('dice').setDescription('Roll for a jackpot on a 6 (Orass only)')
      .addIntegerOption((o) => o.setName('bet').setDescription('Credits to wager').setRequired(true).setMinValue(1))),
```

`execute`:

```ts
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'coinflip' || sub === 'dice') { await runGamble(interaction, sub); return; }
    await runPlay(interaction, sub as 'rest' | 'socialize' | 'game');
  },
```

Import `runGamble` from `'../discord/gambleFlow.js'` and keep the `runPlay` import.

- [ ] **Step 2: Update `runPlay`** — change its signature to `runPlay(interaction, activity: 'rest'|'socialize'|'game')` and use the passed `activity` instead of `interaction.options.getString('activity')`. Everything else (the `playAction` call, the reply formatting via `formatDeltas`) stays.

- [ ] **Step 3: Create `src/discord/gambleFlow.ts`**:

```ts
import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { resolveGamble } from '../world/gambling.js';

export async function runGamble(interaction: ChatInputCommandInteraction, game: 'coinflip' | 'dice'): Promise<void> {
  const db = getDb(interaction.guildId!);
  const bet = interaction.options.getInteger('bet', true);
  const r = resolveGamble(db, interaction.user.id, game, bet, Date.now(), Math.random);
  if (r.outcome === 'rejected') { await interaction.editReply({ content: r.reason }); return; }
  if (r.outcome === 'won') {
    await interaction.editReply({ content: `🎲 You bet ${bet} and **won ${r.profit}**! Balance: ${r.balance}.` });
    return;
  }
  await interaction.editReply({ content: `🎲 You bet ${bet} and lost. Balance: ${r.balance}.` });
}
```

- [ ] **Step 4: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: `/play game` still lifts mood; at a gambling location `/play coinflip bet:50` wins/loses credits; away from one it's refused; `/play dice bet:10` pays big on a 6.

- [ ] **Step 5: Commit**

```bash
git add src/commands/play.ts src/discord/playFlow.ts src/discord/gambleFlow.ts
git commit -m "feat(economy): /play subcommand group with coinflip/dice gambling"
```

---

### Task 7: `/gm gambling` + `/gm economy` config commands

**Files:**
- Modify: `src/commands/gm.ts`

**Interfaces:**
- Consumes: `addGamblingLocation`/`removeGamblingLocation`/`getGamblingLocationIds` and the economy setters (config).
- Produces: `/gm gambling add|remove|list` (mark locations as gambling-enabled) and `/gm economy house-edge|drip` (set the numeric knobs).

Adapter task — verify via build/lint + suite green. Confirm `/gm` stays ≤ 25 subcommand groups (currently 23 → 25 after adding two; if it would exceed 25, fold both into ONE `economy` group with subcommands `gambling-add`/`gambling-remove`/`gambling-list`/`house-edge`/`drip` instead — check the count first with `grep -c "addSubcommandGroup" src/commands/gm.ts`).

- [ ] **Step 1: Check the group budget**

Run: `grep -c "addSubcommandGroup((g) =>" src/commands/gm.ts`
If the result is ≤ 23, add two new groups (`gambling`, `economy`). If it is 24, add ONE combined `economy` group. Proceed with whichever fits.

- [ ] **Step 2: Add the command surface + handlers**

Two-group version:

```ts
    .addSubcommandGroup((g) => g.setName('gambling').setDescription('Gambling locations')
      .addSubcommand((s) => s.setName('add').setDescription('Mark a location as a gambling spot')
        .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true)))
      .addSubcommand((s) => s.setName('remove').setDescription('Unmark a gambling location')
        .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true)))
      .addSubcommand((s) => s.setName('list').setDescription('List gambling locations')))
    .addSubcommandGroup((g) => g.setName('economy').setDescription('Economy tuning')
      .addSubcommand((s) => s.setName('house-edge').setDescription('Set the gambling house edge (0-1)')
        .addNumberOption((o) => o.setName('edge').setDescription('e.g. 0.05').setRequired(true).setMinValue(0).setMaxValue(1)))
      .addSubcommand((s) => s.setName('drip').setDescription('Set the engagement drip (amount/cap/window seconds)')
        .addIntegerOption((o) => o.setName('amount').setDescription('Per-action credits').setMinValue(0))
        .addIntegerOption((o) => o.setName('cap').setDescription('Max per window').setMinValue(0))
        .addIntegerOption((o) => o.setName('window').setDescription('Window seconds').setMinValue(1))))
```

Handlers:

```ts
    } else if (group === 'gambling') {
      if (sub === 'list') {
        const ids = getGamblingLocationIds(db);
        const names = ids.map((id) => getLocation(db, id)?.name ?? id);
        await interaction.editReply({ content: names.length ? names.join('\n') : 'No gambling locations.' });
        return;
      }
      const id = interaction.options.getChannel('location', true).id;
      if (sub === 'add') addGamblingLocation(db, id); else removeGamblingLocation(db, id);
      await interaction.editReply({ content: 'Done.' });
      return;
    } else if (group === 'economy') {
      if (sub === 'house-edge') { setHouseEdge(db, interaction.options.getNumber('edge', true)); }
      else { // drip
        const a = interaction.options.getInteger('amount'); if (a !== null) setDripAmount(db, a);
        const c = interaction.options.getInteger('cap'); if (c !== null) setDripCapPerWindow(db, c);
        const w = interaction.options.getInteger('window'); if (w !== null) setDripWindowSeconds(db, w);
      }
      await interaction.editReply({ content: 'Economy updated.' });
      return;
```

Add the imports (merge into the existing config import block): `getGamblingLocationIds, addGamblingLocation, removeGamblingLocation, setHouseEdge, setDripAmount, setDripCapPerWindow, setDripWindowSeconds`.

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green.

- [ ] **Step 4: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(economy): /gm gambling locations + /gm economy tuning"
```

---

## Self-review (completed)

- **Spec coverage (§4):** starter 1000 (already shipped Phase 2); selling MUD loot + player trade (already exist); Orass gambling — coinflip + dice, ~5% config-driven house edge, win lifts mood, Orass-gated (Tasks 1,4,6,7); passive engagement drip — genuine world actions (first arrival / mining / hunting), hard-capped per rolling window, never message count (Tasks 1,2,3,5). **No gaps.**
- **Exploit-resistance:** arrival drip fires only on first-ever discovery (permanent, once per location), and every drip passes through the windowed cap. Gambling has a genuine house edge (EV `−edge×bet`) so it's a net sink over time.
- **Type consistency:** `GambleOutcome` (Task 4) is consumed by `gambleFlow` (Task 6); `grantDrip(db,userId,now)` (Task 3) is called identically in all three hooks (Task 5) and returns the granted amount; config accessors (Task 1) are used by `grantDrip` (Task 3), `resolveGamble` (Task 4), and `/gm economy` (Task 7).
- **`/play` restructure** preserves the mood subcommands' behavior (Task 6 keeps `playAction`/`formatDeltas`); only the option shape changes.
- **Deferred per spec:** mood's influence on shop/trade prices stays flavor (unchanged); gambling win-mood-lift is a small fixed `+6 happiness` (tunable later).

## Verification (end of phase)

- `npm test` green; `npm run build` + `npm run lint` clean.
- Manual: `/gm gambling add` an Orass location; at it, `/play coinflip bet:50` and `/play dice bet:10` win/lose credits and a win lifts mood; away from it, gambling is refused; arriving at a brand-new location, finishing a mine, and winning a hunt each nudge balance up until the per-window cap; `/gm economy house-edge`/`drip` retune the numbers.
