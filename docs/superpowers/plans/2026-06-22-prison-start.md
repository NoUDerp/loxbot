# Starting Locations & Prison World (Phase 2D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New characters spawn imprisoned at a random cell on a designated prison planet, confined to it (movement + transit gated) until a GM releases them; release is a general path a future earned-release condition can reuse. Falls back to Phase 1's free spawn when no prison is configured.

**Architecture:** A pure `world/prison.ts` (placement, imprisonment checks, release, confined reachability) with no discord.js, unit-tested against in-memory SQLite — same pattern as the prior slices. Containment is enforced at the command/world-helper layer; Phase 1 movement and the world graph are untouched. Thin edits to `/register`, `/move`, `/board`, `/gm`.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` modules must NOT import discord.js. Randomness is injected as `rng(): number` in `[0,1)` (the `/register` command passes `Math.random`; tests pass a stub).
- A prison is **one planet** (`prison_planet` config). Imprisoned characters are confined to that planet's active locations; off-planet open routes are excluded and transit boarding is blocked.
- Release is a single general operation `releasePlayer(db, userId)` — the **earned-release seam**; `/gm release` calls it now, future gameplay calls the same path. No tasks/items referenced this slice.
- Backward compatible: with no prison configured, registration uses the Phase 1 free spawn and `imprisoned = 0`.
- No timed/auto sentences this slice (no new timers → nothing to reconcile on restart; `imprisoned` is persisted DB state).
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                  (modify) add players.imprisoned + players.charge (CREATE + guarded migration)
    repositories/
      players.ts               (modify) imprisoned/charge in PlayerRow + createPlayer; add setImprisoned
      config.ts                (modify) prison_planet + prison_spawn_locations accessors
  world/
    prison.ts                  (new) startingPlacement, isImprisoned, releasePlayer, reachableForPlayer, canBoardTransit
  commands/
    register.ts                (modify) use startingPlacement (inject Math.random); set imprisoned
    move.ts                    (modify) build menu from reachableForPlayer
    board.ts                   (modify) reject when !canBoardTransit
    gm.ts                      (modify) /gm prison planet|cell add|cell remove|list ; /gm release
  types.ts                     (modify) PlayerRow gains imprisoned/charge
README.md                     (modify) Prison section
```

---

### Task 1: Player imprisonment columns

**Files:**
- Modify: `src/db/schema.ts`
- Modify: `src/db/repositories/players.ts`
- Modify: `src/types.ts`
- Test: `src/db/repositories/playersImprison.test.ts`

**Interfaces:**
- Consumes: `Db`, `PlayerRow`, existing `createPlayer`/`getPlayer`.
- Produces: `PlayerRow` gains `imprisoned: 0 | 1` and `charge: string | null`; `createPlayer` accepts optional `imprisoned?: boolean` and `charge?: string | null`; new `setImprisoned(db, userId, imprisoned: boolean, charge?: string | null): void`.

- [ ] **Step 1: Add the columns in `src/db/schema.ts`**

In the `CREATE TABLE IF NOT EXISTS players (...)` block, add two columns before `created_at`:
```sql
  imprisoned INTEGER NOT NULL DEFAULT 0,
  charge TEXT,
```
Then extend the additive migration in `applySchema` (next to the existing `locations.biome` migration) to add them to older DBs:
```ts
  const playerCols = (db.prepare('PRAGMA table_info(players)').all() as { name: string }[]).map((c) => c.name);
  if (!playerCols.includes('imprisoned')) db.exec("ALTER TABLE players ADD COLUMN imprisoned INTEGER NOT NULL DEFAULT 0");
  if (!playerCols.includes('charge')) db.exec('ALTER TABLE players ADD COLUMN charge TEXT');
```

- [ ] **Step 2: Update `PlayerRow` in `src/types.ts`**

Add to the `PlayerRow` interface (after `state`):
```ts
  imprisoned: 0 | 1;
  charge: string | null;
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/playersImprison.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer, getPlayer, setImprisoned } from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('player imprisonment', () => {
  it('defaults imprisoned to 0 and charge to null', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
  });
  it('createPlayer can start a player imprisoned with a charge', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 1, imprisoned: true, charge: 'trespassing' });
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 1, charge: 'trespassing' });
  });
  it('setImprisoned toggles the flag and charge', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 1, imprisoned: true, charge: 'x' });
    setImprisoned(db, 'u1', false, null);
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
  });
  it('re-registering (upsert) updates imprisoned', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 2, imprisoned: true });
    expect(getPlayer(db, 'u1')?.imprisoned).toBe(1);
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/playersImprison.test.ts`
Expected: FAIL — `setImprisoned` not exported / columns missing.

- [ ] **Step 5: Update `src/db/repositories/players.ts`**

Change `createPlayer` to accept and persist the new fields (note the run-object computes the 0/1 and null defaults so existing callers that omit them are unaffected):
```ts
export function createPlayer(
  db: Db,
  p: {
    userId: string;
    characterName: string;
    species: string;
    locationId: string | null;
    now: number;
    imprisoned?: boolean;
    charge?: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO players (user_id, character_name, species, current_location_id, state, imprisoned, charge, created_at)
     VALUES (@userId, @characterName, @species, @locationId, 'active', @imprisoned, @charge, @now)
     ON CONFLICT(user_id) DO UPDATE SET
       character_name = excluded.character_name,
       species = excluded.species,
       current_location_id = excluded.current_location_id,
       state = 'active',
       imprisoned = excluded.imprisoned,
       charge = excluded.charge`,
  ).run({ ...p, imprisoned: p.imprisoned ? 1 : 0, charge: p.charge ?? null });
}
```
Add `setImprisoned`:
```ts
export function setImprisoned(db: Db, userId: string, imprisoned: boolean, charge: string | null = null): void {
  db.prepare('UPDATE players SET imprisoned = ?, charge = ? WHERE user_id = ?').run(imprisoned ? 1 : 0, charge, userId);
}
```

- [ ] **Step 6: Run to verify it passes (and the full suite — the new columns must not break existing player tests)**

Run: `npm test -- src/db/repositories/playersImprison.test.ts && npm test && npm run build`
Expected: new 4 PASS; full suite PASS; build clean.

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/db/repositories/players.ts src/db/repositories/playersImprison.test.ts src/types.ts
git commit -m "feat: add player imprisoned/charge columns and setImprisoned"
```

---

### Task 2: Prison config accessors

**Files:**
- Modify: `src/db/repositories/config.ts`
- Test: `src/db/repositories/configPrison.test.ts`

**Interfaces:**
- Consumes: `Db`, existing `getConfig`/`setConfig`.
- Produces: `getPrisonPlanet(db): string | undefined`, `setPrisonPlanet(db, planet)`, `getPrisonCells(db): string[]`, `addPrisonCell(db, id)`, `removePrisonCell(db, id)`.

- [ ] **Step 1: Write the failing test** in `src/db/repositories/configPrison.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { addPrisonCell, getPrisonCells, getPrisonPlanet, removePrisonCell, setPrisonPlanet } from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('prison config', () => {
  it('round-trips the prison planet', () => {
    const db = freshDb();
    expect(getPrisonPlanet(db)).toBeUndefined();
    setPrisonPlanet(db, 'penal');
    setPrisonPlanet(db, 'gulag'); // upsert
    expect(getPrisonPlanet(db)).toBe('gulag');
  });
  it('manages prison cells as a deduped set', () => {
    const db = freshDb();
    addPrisonCell(db, 'c1');
    addPrisonCell(db, 'c1');
    addPrisonCell(db, 'c2');
    expect(getPrisonCells(db).sort()).toEqual(['c1', 'c2']);
    removePrisonCell(db, 'c1');
    expect(getPrisonCells(db)).toEqual(['c2']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/configPrison.test.ts`
Expected: FAIL — accessors not exported.

- [ ] **Step 3: Implement** — append to `src/db/repositories/config.ts`

```ts
export const getPrisonPlanet = (db: Db) => getConfig(db, 'prison_planet');
export const setPrisonPlanet = (db: Db, planet: string) => setConfig(db, 'prison_planet', planet);

export function getPrisonCells(db: Db): string[] {
  const raw = getConfig(db, 'prison_spawn_locations');
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export function addPrisonCell(db: Db, id: string): void {
  const set = new Set(getPrisonCells(db));
  set.add(id);
  setConfig(db, 'prison_spawn_locations', JSON.stringify([...set]));
}

export function removePrisonCell(db: Db, id: string): void {
  const next = getPrisonCells(db).filter((c) => c !== id);
  setConfig(db, 'prison_spawn_locations', JSON.stringify(next));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/configPrison.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/configPrison.test.ts
git commit -m "feat: add prison planet + cells config accessors"
```

---

### Task 3: Prison world logic (pure)

**Files:**
- Create: `src/world/prison.ts`
- Test: `src/world/prison.test.ts`

**Interfaces:**
- Consumes: `getPlayer`/`setImprisoned` (players), `getLocation` (locations), `getPrisonPlanet`/`getPrisonCells`/`getSpawnLocationId` (config), `getReachable` (graph), `LocationRow`.
- Produces: `startingPlacement(db, rng): { locationId: string; imprisoned: boolean } | null`, `isImprisoned(db, userId): boolean`, `releasePlayer(db, userId): void`, `reachableForPlayer(db, userId): LocationRow[]`, `canBoardTransit(db, userId): boolean`.

- [ ] **Step 1: Write the failing test** in `src/world/prison.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addPrisonCell, setPrisonPlanet, setSpawnLocationId } from '../db/repositories/config.js';
import { setRouteState } from '../db/repositories/routes.js';
import { canBoardTransit, isImprisoned, reachableForPlayer, releasePlayer, startingPlacement } from './prison.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  // prison planet 'penal' with two cells + a yard; free planet 'free' with one place; an open route off-planet
  upsertLocation(db, { id: 'cellA', planet: 'penal', place: 'cell-a', name: 'penal-cell_a', now: 1 });
  upsertLocation(db, { id: 'cellB', planet: 'penal', place: 'cell-b', name: 'penal-cell_b', now: 1 });
  upsertLocation(db, { id: 'yard', planet: 'penal', place: 'yard', name: 'penal-yard', now: 1 });
  upsertLocation(db, { id: 'town', planet: 'free', place: 'town', name: 'free-town', now: 1 });
  setRouteState(db, 'yard', 'town', 'open'); // off-planet escape route
  setPrisonPlanet(db, 'penal');
  addPrisonCell(db, 'cellA');
  addPrisonCell(db, 'cellB');
  return db;
}

describe('startingPlacement', () => {
  it('picks a random prison cell and imprisons when a prison is configured', () => {
    const db = world();
    expect(startingPlacement(db, () => 0)).toEqual({ locationId: 'cellA', imprisoned: true });
    expect(startingPlacement(db, () => 0.99)).toEqual({ locationId: 'cellB', imprisoned: true });
  });
  it('falls back to the free spawn (not imprisoned) when no prison is configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'spawn', planet: 'free', place: 'plaza', name: 'free-plaza', now: 1 });
    setSpawnLocationId(db, 'spawn');
    expect(startingPlacement(db, () => 0)).toEqual({ locationId: 'spawn', imprisoned: false });
  });
  it('returns null when nothing is configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(startingPlacement(db, () => 0)).toBeNull();
  });
});

describe('containment', () => {
  it('imprisoned players reach only prison-planet locations', () => {
    const db = world();
    createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'yard', now: 1, imprisoned: true });
    // yard neighbors: cellA, cellB (same planet) + town (open route, off-planet)
    expect(reachableForPlayer(db, 'u1').map((l) => l.id).sort()).toEqual(['cellA', 'cellB']);
    expect(isImprisoned(db, 'u1')).toBe(true);
    expect(canBoardTransit(db, 'u1')).toBe(false);
  });
  it('released players reach everything (incl. off-planet) and can board', () => {
    const db = world();
    createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'yard', now: 1, imprisoned: true });
    releasePlayer(db, 'u1');
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
    expect(reachableForPlayer(db, 'u1').map((l) => l.id).sort()).toEqual(['cellA', 'cellB', 'town']);
    expect(canBoardTransit(db, 'u1')).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/prison.test.ts`
Expected: FAIL — cannot find module `./prison.js`.

- [ ] **Step 3: Implement `src/world/prison.ts`**

```ts
import { getPrisonCells, getPrisonPlanet, getSpawnLocationId } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer, setImprisoned } from '../db/repositories/players.js';
import type { Db, LocationRow } from '../types.js';
import { getReachable } from './graph.js';

export function startingPlacement(db: Db, rng: () => number): { locationId: string; imprisoned: boolean } | null {
  const planet = getPrisonPlanet(db);
  const cells = getPrisonCells(db).filter((id) => getLocation(db, id)?.state === 'active');
  if (planet && cells.length > 0) {
    const cell = cells[Math.floor(rng() * cells.length)];
    return { locationId: cell, imprisoned: true };
  }
  const spawn = getSpawnLocationId(db);
  if (spawn && getLocation(db, spawn)?.state === 'active') {
    return { locationId: spawn, imprisoned: false };
  }
  return null;
}

export function isImprisoned(db: Db, userId: string): boolean {
  return getPlayer(db, userId)?.imprisoned === 1;
}

/** The single release path — GM release now; future earned-release reuses it. */
export function releasePlayer(db: Db, userId: string): void {
  setImprisoned(db, userId, false, null);
}

export function reachableForPlayer(db: Db, userId: string): LocationRow[] {
  const player = getPlayer(db, userId);
  if (!player || !player.current_location_id) return [];
  const reachable = getReachable(db, player.current_location_id);
  if (player.imprisoned !== 1) return reachable;
  const planet = getPrisonPlanet(db);
  return reachable.filter((loc) => loc.planet === planet);
}

export function canBoardTransit(db: Db, userId: string): boolean {
  return !isImprisoned(db, userId);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/prison.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/prison.ts src/world/prison.test.ts
git commit -m "feat: add prison world logic (placement, containment, release)"
```

---

### Task 4: Wire prison start into /register

**Files:**
- Modify: `src/commands/register.ts`
- Test: `src/commands/register.test.ts`

**Interfaces:**
- Consumes: `startingPlacement` (prison), `createPlayer`, `getPlayer`, `speciesExists`.
- Produces: `registerCharacter(db, input, rng): { ok, message, spawnId?, imprisoned? }` — now takes an injected `rng` and uses `startingPlacement` (prison cell + imprisoned, or free spawn).

- [ ] **Step 1: Update the existing tests + add prison cases** in `src/commands/register.test.ts`

Two edits:
(a) Every existing `registerCharacter(db, { ... })` call gains a third argument `() => 0` (the rng). For example the happy-path call becomes:
```ts
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
```
Apply the same `, () => 0` addition to the unknown-species, already-registered, spawn-inactive, and already-registered-message calls. Their existing assertions remain valid (no prison configured → free spawn, `imprisoned` false).

(b) Add a new prison test (uses the existing `addSpecies` import; add `setPrisonPlanet`/`addPrisonCell` to the import from `../db/repositories/config.js`):
```ts
  it('spawns a new character imprisoned at a prison cell', () => {
    const db = new Database(':memory:');
    applySchema(db);
    addSpecies(db, 'vulpine');
    upsertLocation(db, { id: 'cell', planet: 'penal', place: 'cell', name: 'penal-cell', now: 1 });
    setPrisonPlanet(db, 'penal');
    addPrisonCell(db, 'cell');
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    expect(res).toMatchObject({ ok: true, spawnId: 'cell', imprisoned: true });
    expect(getPlayer(db, 'u1')).toMatchObject({ current_location_id: 'cell', imprisoned: 1 });
  });
```
(Ensure `Database`, `applySchema`, `addSpecies`, `upsertLocation`, `getPlayer` are imported — most already are in this test file.)

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/commands/register.test.ts`
Expected: FAIL — `registerCharacter` takes 2 args / new prison test red.

- [ ] **Step 3: Update `src/commands/register.ts`**

Replace the `registerCharacter` helper and the command's call site. New helper:
```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { speciesExists } from '../db/repositories/species.js';
import { makeVisibilityFns } from '../discord/visibility.js';
import { recordDiscovery } from '../world/discovery.js';
import { startingPlacement } from '../world/prison.js';
import type { Command, Db } from '../types.js';

export function registerCharacter(
  db: Db,
  input: { userId: string; name: string; species: string; now: number },
  rng: () => number,
): { ok: boolean; message: string; spawnId?: string; imprisoned?: boolean } {
  const existing = getPlayer(db, input.userId);
  if (existing && existing.state === 'active') {
    return { ok: false, message: 'You already have a character.' };
  }
  if (!speciesExists(db, input.species)) {
    return { ok: false, message: `Unknown species "${input.species}".` };
  }
  const placement = startingPlacement(db, rng);
  if (!placement) {
    return { ok: false, message: 'No starting location is configured. Ask a GM to set one.' };
  }
  createPlayer(db, {
    userId: input.userId,
    characterName: input.name,
    species: input.species,
    locationId: placement.locationId,
    imprisoned: placement.imprisoned,
    now: input.now,
  });
  const message = placement.imprisoned
    ? `Welcome, ${input.name}. You come to in a holding cell.`
    : `Welcome, ${input.name}.`;
  return { ok: true, message, spawnId: placement.locationId, imprisoned: placement.imprisoned };
}

const register: Command = {
  data: new SlashCommandBuilder()
    .setName('register')
    .setDescription('Create your character and enter the world.')
    .addStringOption((o) => o.setName('name').setDescription('Your character name').setRequired(true))
    .addStringOption((o) => o.setName('species').setDescription('Your species').setRequired(true).setAutocomplete(true)),
  async execute(interaction) {
    const db = getDb();
    const name = interaction.options.getString('name', true);
    const species = interaction.options.getString('species', true);
    const result = registerCharacter(db, { userId: interaction.user.id, name, species, now: Date.now() }, Math.random);
    if (!result.ok || !result.spawnId) {
      await interaction.reply({ content: result.message, ephemeral: true });
      return;
    }
    const { grantView } = makeVisibilityFns(interaction.client);
    await grantView(interaction.user.id, result.spawnId);
    try {
      recordDiscovery(db, interaction.user.id, result.spawnId, Date.now());
    } catch (error) {
      console.error('recordDiscovery (register) failed:', error);
    }
    await interaction.reply({ content: result.message, ephemeral: true });
  },
};

export default register;
```
(This preserves Phase 2B's discovery-on-register and its try/catch guard; only the placement source and the rng arg are new. Keep the species-autocomplete handling that lives in `interactionCreate.ts` unchanged.)

- [ ] **Step 4: Run to verify it passes (and build)**

Run: `npm test -- src/commands/register.test.ts && npm run build`
Expected: tests PASS; build clean.

- [ ] **Step 5: Commit**

```bash
git add src/commands/register.ts src/commands/register.test.ts
git commit -m "feat: spawn new characters imprisoned at a prison cell"
```

---

### Task 5: Containment in /move and /board

**Files:**
- Modify: `src/commands/move.ts`
- Modify: `src/commands/board.ts`

**Interfaces:**
- Consumes: `reachableForPlayer`, `canBoardTransit` (prison).

- [ ] **Step 1: Use `reachableForPlayer` in `src/commands/move.ts`**

Add `import { reachableForPlayer } from '../world/prison.js';`. Replace the line that computes reachable destinations — currently:
```ts
    const reachable = getReachable(db, player.current_location_id);
```
with:
```ts
    const reachable = reachableForPlayer(db, interaction.user.id);
```
Keep everything else (the registered/at-a-location guard above it, the empty-reachable reply, the select-menu, `beginTransit`). If `getReachable` is now unused in `move.ts`, remove its import; if it is still referenced elsewhere in the file, leave it.

- [ ] **Step 2: Block boarding while imprisoned in `src/commands/board.ts`**

Add `import { canBoardTransit } from '../world/prison.js';`. After the existing registered/at-a-location guard and before computing `boardable`, add:
```ts
    if (!canBoardTransit(db, interaction.user.id)) {
      await interaction.reply({ content: "You can't board a flight while imprisoned.", ephemeral: true });
      return;
    }
```

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests still pass (these are thin command edits; behavior is covered by the prison.ts unit tests).

- [ ] **Step 4: Commit**

```bash
git add src/commands/move.ts src/commands/board.ts
git commit -m "feat: confine imprisoned players in /move and /board"
```

---

### Task 6: GM prison tools, release, and docs

**Files:**
- Modify: `src/commands/gm.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: `setPrisonPlanet`/`addPrisonCell`/`removePrisonCell`/`getPrisonPlanet`/`getPrisonCells` (config), `releasePlayer` (prison), `getLocation` (for the list display).

- [ ] **Step 1: Add the builder + dispatch in `src/commands/gm.ts`**

Add imports (with `.js`, only those not already present):
```ts
import { addPrisonCell, getPrisonCells, getPrisonPlanet, removePrisonCell, setPrisonPlanet } from '../db/repositories/config.js';
import { releasePlayer } from '../world/prison.js';
```
(`getLocation` is already imported in gm.ts; if not, add it from `../db/repositories/locations.js`.)

Add a `prison` subcommand group plus a top-level `release` subcommand to the `/gm` builder:
```ts
    .addSubcommandGroup((g) =>
      g.setName('prison').setDescription('Prison configuration')
        .addSubcommand((s) => s.setName('planet').setDescription('Set the prison planet')
          .addStringOption((o) => o.setName('planet').setDescription('Planet name').setRequired(true)))
        .addSubcommand((s) => s.setName('cell-add').setDescription('Add a prison spawn cell')
          .addChannelOption((o) => o.setName('location').setDescription('Cell location').setRequired(true)))
        .addSubcommand((s) => s.setName('cell-remove').setDescription('Remove a prison spawn cell')
          .addChannelOption((o) => o.setName('location').setDescription('Cell location').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('Show the prison planet and cells')))
    .addSubcommand((s) => s.setName('release').setDescription('Release a character from prison')
      .addUserOption((o) => o.setName('player').setDescription('Player to release').setRequired(true)))
```

Add dispatch branches (alongside the other `else if (group === ...)` branches, and the top-level `sub ===` branches like `restore`/`move`/`backup`):
```ts
    } else if (group === 'prison') {
      if (sub === 'planet') {
        setPrisonPlanet(db, interaction.options.getString('planet', true));
        message = 'Prison planet set.';
      } else if (sub === 'cell-add') {
        addPrisonCell(db, interaction.options.getChannel('location', true).id);
        message = 'Prison cell added.';
      } else if (sub === 'cell-remove') {
        removePrisonCell(db, interaction.options.getChannel('location', true).id);
        message = 'Prison cell removed.';
      } else {
        const planet = getPrisonPlanet(db) ?? '(none)';
        const cells = getPrisonCells(db).map((id) => getLocation(db, id)?.name ?? id);
        message = `Prison planet: ${planet}\nCells: ${cells.length ? cells.join(', ') : '(none)'}`;
      }
    } else if (sub === 'release') {
      releasePlayer(db, interaction.options.getUser('player', true).id);
      message = 'Character released.';
    }
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests PASS.

- [ ] **Step 3: Update `README.md`** — add a "Starting & Prison (Phase 2D)" subsection under the Game section:

```markdown
### Starting & Prison (Phase 2D)

New characters begin **imprisoned**: `/register` drops them in a random **cell** on the
**prison planet**. While imprisoned they can `/move` only within the prison planet and
can't `/board` off-world flights. A GM frees a character with `/gm release player:<user>`,
opening the full world. With no prison configured, characters start at the single free
spawn instead.

**GM setup:** `/gm prison planet planet:<name>`, `/gm prison cell-add location:<channel>`
(repeat for each cell), `/gm prison list`, and `/gm release player:<user>`.
```

- [ ] **Step 4: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm prison config and /gm release"
```

---

## Deployment note

After deploying, run `npm run deploy` to register the new `/gm prison` and `/gm release`
subcommands with Discord (`/register`, `/move`, `/board` are already registered; their
behavior changed but their signatures did not).

## Phase 2D acceptance

- With a prison configured, `/register` spawns a new character imprisoned at a random
  cell; with none configured, they start at the Phase 1 free spawn, not imprisoned.
- Imprisoned characters `/move` only among prison-planet locations and can't `/board`.
- `/gm release` clears the charge; the character immediately regains the full world and
  can board flights. `releasePlayer` is the single release path (earned-release seam).
- GMs configure the prison via `/gm prison planet|cell-add|cell-remove|list`.
- Backward compatible; no new timers. All prison logic is unit-tested against in-memory
  SQLite.
```
