# Orientation, Registration & Editable Character — Implementation Plan (Phase 2 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New members are greeted in an `#orientation` channel and walked through a rules → age-consent → registry wizard that creates their character (with bio, multiple-choice traits, and a portrait), grants a 1000-credit starter, and sets their server nickname; players can view and edit their character via `/character`.

**Architecture:** Keep the existing pure-core `registerCharacter` seam and extend it (profile fields + starter grant). Store profile fields on `players`; trait option lists and the starter amount live in config. The Discord UI is a multi-step ephemeral wizard: because Discord modals hold only text inputs, species + the three traits are collected with **string-select menus** and name/bio/portrait with a **modal**. Only the persistent **Begin** button is routed through `interactionCreate`; everything after rides component collectors + `awaitModalSubmit` on the live ephemeral interaction. A pure `buildCharacterSheet` model (mirroring `buildMapModel`) is rendered by `/character` and the orientation summary.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

**Source spec:** `docs/specs/2026-07-04-stellarmeshed-living-world-design.md` §2.

## Global Constraints

- ESM + NodeNext: every relative import MUST include the `.js` extension.
- Pure-core layering: `src/world/` and `src/db/` MUST NOT import `discord.js`; `now()`/`rng()` are injected, never called directly in core.
- Per-guild DB: repository functions take `db: Db` resolved by the caller from `interaction.guildId`.
- One character per Discord ID. Editing name/bio/traits/portrait mutates the SAME character; **species is locked after registration**.
- Starter grant is exactly **1000** credits (config `starter_balance`, default 1000), granted once at character creation.
- Discord modals contain only text inputs — never put a select menu in a modal. Traits/species use string-select menus in messages.
- The command router (`interactionCreate.ts`) defers every chat-input command up front; command handlers reply via `interaction.editReply`. Modals may only be shown from a NOT-yet-deferred component interaction (button/select), never from a deferred slash command.
- Nickname sync must degrade gracefully: if the bot lacks Manage Nicknames, is below the member in the role hierarchy, or the member is the guild owner, registration still succeeds (nickname is best-effort, never throws up the stack).
- After each task: `npm test`, `npm run build`, `npm run lint` — all green/clean before commit.

---

## File map

- Modify `src/db/schema.ts` — profile columns on `players` + additive migration.
- Modify `src/types.ts` — extend `PlayerRow`; add `CharacterProfile`, `CharacterSheet` interfaces.
- Modify `src/db/repositories/config.ts` — `starter_balance`, `orientation_channel_id`, trait option lists.
- Modify `src/db/repositories/players.ts` — `getCharacterProfile`, `setCharacterProfile`.
- Modify `src/commands/register.ts` — `registerCharacter` accepts profile + grants starter.
- Create `src/world/character.ts` — `editCharacter` (species-locked) + `buildCharacterSheet` (pure model).
- Create `src/discord/identity.ts` — `setCharacterNickname(member, name)` (best-effort).
- Create `src/discord/orientation.ts` — greeter (post/pin Begin button) + the wizard flow.
- Modify `src/events/interactionCreate.ts` — route the persistent `orientation:begin` button.
- Create `src/events/guildMemberAdd.ts` — greet joiners in the orientation channel.
- Create `src/commands/character.ts` — `/character` sheet embed + Edit button → modal → `editCharacter`.
- Modify `src/commands/gm.ts` — `/gm config orientation-channel`; `/gm traits set|list`.
- Tests: `src/db/repositories/players.test.ts` (or `playersProfile.test.ts`), `src/db/repositories/config.test.ts`, `src/commands/register.test.ts`, `src/world/character.test.ts`.

---

### Task 1: Profile columns on `players` + types

**Files:**
- Modify: `src/db/schema.ts` (players CREATE + migration block), `src/types.ts` (`PlayerRow`)
- Test: `src/db/repositories/playersProfile.test.ts` (create)

**Interfaces:**
- Produces: `players` gains `bio TEXT`, `pronouns TEXT`, `origin TEXT`, `demeanor TEXT`, `portrait_url TEXT` (all nullable). `PlayerRow` gains `bio: string | null; pronouns: string | null; origin: string | null; demeanor: string | null; portrait_url: string | null`.

- [ ] **Step 1: Write the failing test**

Create `src/db/repositories/playersProfile.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer, getPlayer } from './players.js';

describe('players profile columns', () => {
  it('defaults profile fields to null on a new player', () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    const p = getPlayer(db, 'u1') as Record<string, unknown>;
    expect(p.bio).toBeNull();
    expect(p.pronouns).toBeNull();
    expect(p.origin).toBeNull();
    expect(p.demeanor).toBeNull();
    expect(p.portrait_url).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/playersProfile.test.ts`
Expected: FAIL — selecting `bio`/`pronouns`/… errors (columns don't exist).

- [ ] **Step 3: Add columns + migration + type**

In `src/db/schema.ts`, add the five columns to the `players` CREATE TABLE (after `balance`):

```sql
  bio TEXT,
  pronouns TEXT,
  origin TEXT,
  demeanor TEXT,
  portrait_url TEXT
```

In `applySchema`, extend the existing `players` migration block (it already computes `playerCols`) by appending:

```ts
  if (!playerCols.includes('bio')) db.exec('ALTER TABLE players ADD COLUMN bio TEXT');
  if (!playerCols.includes('pronouns')) db.exec('ALTER TABLE players ADD COLUMN pronouns TEXT');
  if (!playerCols.includes('origin')) db.exec('ALTER TABLE players ADD COLUMN origin TEXT');
  if (!playerCols.includes('demeanor')) db.exec('ALTER TABLE players ADD COLUMN demeanor TEXT');
  if (!playerCols.includes('portrait_url')) db.exec('ALTER TABLE players ADD COLUMN portrait_url TEXT');
```

In `src/types.ts`, add to `PlayerRow` (after `balance: number;`):

```ts
  bio: string | null;
  pronouns: string | null;
  origin: string | null;
  demeanor: string | null;
  portrait_url: string | null;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/playersProfile.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/playersProfile.test.ts
git commit -m "feat(onboarding): add character profile columns to players"
```

---

### Task 2: Config — starter balance, orientation channel, trait options

**Files:**
- Modify: `src/db/repositories/config.ts`
- Test: `src/db/repositories/config.test.ts` (append)

**Interfaces:**
- Produces:
  - `getStarterBalance(db): number` (default 1000) / `setStarterBalance(db, n)`.
  - `getOrientationChannelId(db): string | undefined` / `setOrientationChannelId(db, id)`.
  - `getTraitOptions(db, field: 'pronouns'|'origin'|'demeanor'): string[]` / `setTraitOptions(db, field, options: string[])`. Defaults: pronouns `['they/them','she/her','he/him','it/its','any']`; origin `['Orass-born','Stationer','Drifter','Corebred','Unknown']`; demeanor `['Guarded','Warm','Brash','Aloof','Curious','Weary']`.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/config.test.ts`:

```ts
import {
  getStarterBalance, setStarterBalance,
  getOrientationChannelId, setOrientationChannelId,
  getTraitOptions, setTraitOptions,
} from './config.js';

describe('onboarding config', () => {
  it('starter balance defaults to 1000 and persists', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getStarterBalance(db)).toBe(1000);
    setStarterBalance(db, 500);
    expect(getStarterBalance(db)).toBe(500);
  });

  it('orientation channel is unset until configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getOrientationChannelId(db)).toBeUndefined();
    setOrientationChannelId(db, '123');
    expect(getOrientationChannelId(db)).toBe('123');
  });

  it('trait options have defaults and persist overrides', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getTraitOptions(db, 'pronouns')).toContain('they/them');
    expect(getTraitOptions(db, 'demeanor').length).toBeGreaterThan(0);
    setTraitOptions(db, 'origin', ['Voidborn', 'Terran']);
    expect(getTraitOptions(db, 'origin')).toEqual(['Voidborn', 'Terran']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: FAIL — the new accessors are not exported.

- [ ] **Step 3: Implement**

Append to `src/db/repositories/config.ts`:

```ts
export function getStarterBalance(db: Db): number {
  const v = getConfig(db, 'starter_balance');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 1000;
}
export function setStarterBalance(db: Db, amount: number): void {
  setConfig(db, 'starter_balance', String(amount));
}

export const getOrientationChannelId = (db: Db) => getConfig(db, 'orientation_channel_id');
export const setOrientationChannelId = (db: Db, id: string) =>
  setConfig(db, 'orientation_channel_id', id);

const TRAIT_DEFAULTS: Record<'pronouns' | 'origin' | 'demeanor', string[]> = {
  pronouns: ['they/them', 'she/her', 'he/him', 'it/its', 'any'],
  origin: ['Orass-born', 'Stationer', 'Drifter', 'Corebred', 'Unknown'],
  demeanor: ['Guarded', 'Warm', 'Brash', 'Aloof', 'Curious', 'Weary'],
};

export function getTraitOptions(db: Db, field: 'pronouns' | 'origin' | 'demeanor'): string[] {
  const raw = getConfig(db, `trait_options_${field}`);
  if (!raw) return TRAIT_DEFAULTS[field];
  const parsed = JSON.parse(raw) as string[];
  return parsed.length ? parsed : TRAIT_DEFAULTS[field];
}
export function setTraitOptions(db: Db, field: 'pronouns' | 'origin' | 'demeanor', options: string[]): void {
  setConfig(db, `trait_options_${field}`, JSON.stringify(options));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts
git commit -m "feat(onboarding): config for starter balance, orientation channel, trait options"
```

---

### Task 3: Profile repository accessors

**Files:**
- Modify: `src/db/repositories/players.ts`
- Test: `src/db/repositories/playersProfile.test.ts` (append)

**Interfaces:**
- Consumes: `PlayerRow` (Task 1).
- Produces:
  - `getCharacterProfile(db, userId): { bio, pronouns, origin, demeanor, portrait_url } | undefined` (fields `string | null`).
  - `setCharacterProfile(db, userId, fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null }): void` — updates only provided fields (`name` maps to `character_name`); never changes species.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/playersProfile.test.ts`:

```ts
import { getCharacterProfile, setCharacterProfile } from './players.js';

describe('character profile accessors', () => {
  it('updates only provided fields and never touches species', () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    setCharacterProfile(db, 'u1', { name: 'Vael Corr', bio: 'Talks to ships.', pronouns: 'they/them' });
    const p = getPlayer(db, 'u1')!;
    expect(p.character_name).toBe('Vael Corr');
    expect(p.species).toBe('thren');
    const prof = getCharacterProfile(db, 'u1')!;
    expect(prof.bio).toBe('Talks to ships.');
    expect(prof.pronouns).toBe('they/them');
    expect(prof.origin).toBeNull();
    // A second partial update leaves earlier fields intact.
    setCharacterProfile(db, 'u1', { demeanor: 'Guarded' });
    expect(getCharacterProfile(db, 'u1')!.bio).toBe('Talks to ships.');
    expect(getCharacterProfile(db, 'u1')!.demeanor).toBe('Guarded');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/playersProfile.test.ts`
Expected: FAIL — `getCharacterProfile`/`setCharacterProfile` not exported.

- [ ] **Step 3: Implement**

Append to `src/db/repositories/players.ts`:

```ts
export function getCharacterProfile(
  db: Db,
  userId: string,
): { bio: string | null; pronouns: string | null; origin: string | null; demeanor: string | null; portrait_url: string | null } | undefined {
  return db
    .prepare('SELECT bio, pronouns, origin, demeanor, portrait_url FROM players WHERE user_id = ?')
    .get(userId) as
    | { bio: string | null; pronouns: string | null; origin: string | null; demeanor: string | null; portrait_url: string | null }
    | undefined;
}

export function setCharacterProfile(
  db: Db,
  userId: string,
  fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null },
): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const map: [keyof typeof fields, string][] = [
    ['name', 'character_name'], ['bio', 'bio'], ['pronouns', 'pronouns'],
    ['origin', 'origin'], ['demeanor', 'demeanor'], ['portraitUrl', 'portrait_url'],
  ];
  for (const [key, col] of map) {
    if (fields[key] !== undefined) { sets.push(`${col} = ?`); vals.push(fields[key]); }
  }
  if (sets.length === 0) return;
  vals.push(userId);
  db.prepare(`UPDATE players SET ${sets.join(', ')} WHERE user_id = ?`).run(...vals);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/playersProfile.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/players.ts src/db/repositories/playersProfile.test.ts
git commit -m "feat(onboarding): character profile get/set accessors"
```

---

### Task 4: `registerCharacter` accepts profile + grants starter balance

**Files:**
- Modify: `src/commands/register.ts` (the exported `registerCharacter` function only; leave the command's execute untouched except passing new args if needed)
- Test: `src/commands/register.test.ts` (append)

**Interfaces:**
- Consumes: `setCharacterProfile`, `addBalance` (players), `getStarterBalance` (config), existing `createPlayer`, `startingPlacement`, `speciesExists`.
- Produces: `registerCharacter(db, input, rng)` where `input` is now `{ userId: string; name: string; species: string; now: number; profile?: { bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null } }`. On success it also writes the profile fields and grants `getStarterBalance(db)` once. Return shape unchanged (`{ ok, message, spawnId?, imprisoned? }`).

- [ ] **Step 1: Write the failing test**

Append to `src/commands/register.test.ts` (reuse its existing setup pattern for a DB with a spawn location + species; mirror the file's existing helpers):

```ts
import { getBalance } from '../db/repositories/players.js';
import { getCharacterProfile } from '../db/repositories/players.js';

describe('registerCharacter profile + starter', () => {
  it('grants the starter balance and stores profile fields', () => {
    const db = makeWorld(); // existing helper: creates spawn location + 'thren' species + spawn config
    const res = registerCharacter(
      db,
      { userId: 'u1', name: 'Vael', species: 'thren', now: 0, profile: { bio: 'Hi', pronouns: 'they/them' } },
      () => 0,
    );
    expect(res.ok).toBe(true);
    expect(getBalance(db, 'u1')).toBe(1000);
    expect(getCharacterProfile(db, 'u1')!.bio).toBe('Hi');
    expect(getCharacterProfile(db, 'u1')!.pronouns).toBe('they/them');
  });
});
```

If `register.test.ts` has no reusable `makeWorld()` helper, build the DB inline exactly as the file's existing tests do (applySchema; upsertLocation for the spawn; addSpecies(db,'thren'); setSpawnLocationId(db, spawnId)). Match the existing file's imports/style.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/commands/register.test.ts`
Expected: FAIL — balance is 0 and profile fields are null (starter/profile not written).

- [ ] **Step 3: Implement**

In `src/commands/register.ts`, add imports:

```ts
import { createPlayer, getPlayer, setCharacterProfile, addBalance } from '../db/repositories/players.js';
import { getStarterBalance } from '../db/repositories/config.js';
```

(Adjust the existing `players` import line to include `setCharacterProfile, addBalance`.)

Change the `input` param type to add the optional `profile`, and after the successful `createPlayer(...)` call, before building `message`, add:

```ts
  if (input.profile) {
    setCharacterProfile(db, input.userId, input.profile);
  }
  addBalance(db, input.userId, getStarterBalance(db));
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/commands/register.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/commands/register.ts src/commands/register.test.ts
git commit -m "feat(onboarding): registerCharacter stores profile + grants starter balance"
```

---

### Task 5: `editCharacter` + `buildCharacterSheet` (pure core)

**Files:**
- Create: `src/world/character.ts`
- Test: `src/world/character.test.ts` (create)

**Interfaces:**
- Consumes: `getPlayer`, `setCharacterProfile`, `getCharacterProfile`, `getBalance` (players); `getLocation` (locations).
- Produces:
  - `editCharacter(db, userId, fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null }): { ok: boolean; reason?: string }` — rejects if no active character; never changes species (species is not an accepted field); applies via `setCharacterProfile`.
  - `buildCharacterSheet(db, userId): CharacterSheet | null` where `CharacterSheet = { name, species, pronouns, origin, demeanor, bio, portraitUrl, balance, locationName }` (add to `src/types.ts`).

- [ ] **Step 1: Write the failing test**

Create `src/world/character.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { editCharacter, buildCharacterSheet } from './character.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'L', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
  return db;
}

describe('editCharacter', () => {
  it('edits profile fields but never species', () => {
    const db = setup();
    const r = editCharacter(db, 'u1', { name: 'Vael Corr', bio: 'Dock-hand', demeanor: 'Guarded' });
    expect(r.ok).toBe(true);
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet.name).toBe('Vael Corr');
    expect(sheet.bio).toBe('Dock-hand');
    expect(sheet.demeanor).toBe('Guarded');
    expect(sheet.species).toBe('thren'); // unchanged
  });

  it('rejects when there is no character', () => {
    const db = setup();
    expect(editCharacter(db, 'nobody', { bio: 'x' }).ok).toBe(false);
  });
});

describe('buildCharacterSheet', () => {
  it('returns null for an unknown user and a full sheet otherwise', () => {
    const db = setup();
    expect(buildCharacterSheet(db, 'nobody')).toBeNull();
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet).toMatchObject({ name: 'Vael', species: 'thren', balance: 0, locationName: 'Plaza' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/character.test.ts`
Expected: FAIL — module `./character.js` does not exist.

- [ ] **Step 3: Implement**

Add to `src/types.ts`:

```ts
export interface CharacterSheet {
  name: string;
  species: string;
  pronouns: string | null;
  origin: string | null;
  demeanor: string | null;
  bio: string | null;
  portraitUrl: string | null;
  balance: number;
  locationName: string | null;
}
```

Create `src/world/character.ts`:

```ts
import { getLocation } from '../db/repositories/locations.js';
import { getBalance, getCharacterProfile, getPlayer, setCharacterProfile } from '../db/repositories/players.js';
import type { CharacterSheet, Db } from '../types.js';

export function editCharacter(
  db: Db,
  userId: string,
  fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null },
): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') {
    return { ok: false, reason: 'You have not registered a character yet.' };
  }
  setCharacterProfile(db, userId, fields); // species is not an accepted field → can never change
  return { ok: true };
}

export function buildCharacterSheet(db: Db, userId: string): CharacterSheet | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return null;
  const prof = getCharacterProfile(db, userId);
  const locationName = player.current_location_id
    ? getLocation(db, player.current_location_id)?.name ?? null
    : null;
  return {
    name: player.character_name,
    species: player.species,
    pronouns: prof?.pronouns ?? null,
    origin: prof?.origin ?? null,
    demeanor: prof?.demeanor ?? null,
    bio: prof?.bio ?? null,
    portraitUrl: prof?.portrait_url ?? null,
    balance: getBalance(db, userId),
    locationName,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/character.test.ts`
Expected: PASS. Then `npm test` — all green.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/world/character.ts src/world/character.test.ts
git commit -m "feat(onboarding): editCharacter + buildCharacterSheet pure core"
```

---

### Task 6: Nickname sync helper (best-effort)

**Files:**
- Create: `src/discord/identity.ts`

**Interfaces:**
- Produces: `setCharacterNickname(member: GuildMember, name: string): Promise<void>` — sets the member's server nickname to `name`, swallowing any error (missing permission, hierarchy, guild owner). Never throws.

This is a Discord adapter (no unit test). Verify via build/lint and a manual note.

- [ ] **Step 1: Implement**

Create `src/discord/identity.ts`:

```ts
import type { GuildMember } from 'discord.js';

/**
 * Best-effort: set a member's server nickname to their character name. Fails
 * silently if the bot lacks Manage Nicknames, is below the member in the role
 * hierarchy, or the member is the guild owner (Discord forbids renaming the
 * owner). Registration must never fail because a nickname could not be set.
 */
export async function setCharacterNickname(member: GuildMember, name: string): Promise<void> {
  // Discord caps nicknames at 32 chars.
  const nick = name.slice(0, 32);
  await member.setNickname(nick).catch((err) => {
    console.warn(`Could not set nickname for ${member.id}: ${err instanceof Error ? err.message : err}`);
  });
}
```

- [ ] **Step 2: Build + lint**

Run: `npm run build && npm run lint`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/discord/identity.ts
git commit -m "feat(onboarding): best-effort character nickname sync helper"
```

---

### Task 7: `/gm config orientation-channel` + `/gm traits set|list`

**Files:**
- Modify: `src/commands/gm.ts` (add an `orientation-channel` subcommand to the existing `config` group; add a new `traits` subcommand group)

**Interfaces:**
- Consumes: `setOrientationChannelId`, `getTraitOptions`, `setTraitOptions` (config).
- Produces: GM can set the orientation channel and the three trait option lists.

Adapter task — verify via build/lint + full test suite green (no regressions).

- [ ] **Step 1: Add the command surface + handlers**

In the `config` subcommand group builder, add:

```ts
        .addSubcommand((s) => s.setName('orientation-channel').setDescription('Set the #orientation channel')
          .addChannelOption((o) => o.setName('channel').setDescription('Orientation channel').setRequired(true)))
```

Add a new subcommand group after `config`:

```ts
    .addSubcommandGroup((g) =>
      g
        .setName('traits')
        .setDescription('Character trait option lists')
        .addSubcommand((s) => s.setName('set').setDescription('Set a trait option list (comma-separated)')
          .addStringOption((o) => o.setName('field').setDescription('pronouns | origin | demeanor').setRequired(true)
            .addChoices({ name: 'pronouns', value: 'pronouns' }, { name: 'origin', value: 'origin' }, { name: 'demeanor', value: 'demeanor' }))
          .addStringOption((o) => o.setName('options').setDescription('Comma-separated options').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('Show current trait option lists')))
```

In the `config` handler branch, add an `orientation-channel` case:

```ts
      else if (sub === 'orientation-channel') { setOrientationChannelId(db, interaction.options.getChannel('channel', true).id); await interaction.editReply({ content: 'Orientation channel set.' }); return; }
```

Add a new handler branch:

```ts
    } else if (group === 'traits') {
      if (sub === 'list') {
        const lines = (['pronouns', 'origin', 'demeanor'] as const).map((f) => `**${f}**: ${getTraitOptions(db, f).join(', ')}`);
        await interaction.editReply({ content: lines.join('\n') });
        return;
      }
      const field = interaction.options.getString('field', true) as 'pronouns' | 'origin' | 'demeanor';
      const options = interaction.options.getString('options', true).split(',').map((s) => s.trim()).filter(Boolean);
      setTraitOptions(db, field, options);
      await interaction.editReply({ content: `Set ${field} options.` });
      return;
```

Add the imports to `gm.ts`:

```ts
import { setOrientationChannelId, getTraitOptions, setTraitOptions } from '../db/repositories/config.js';
```

(Merge into the existing config import if one exists — do not duplicate the module import.)

- [ ] **Step 2: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: `/gm config orientation-channel`, `/gm traits set field:origin options:Voidborn,Terran`, `/gm traits list`.

- [ ] **Step 3: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(onboarding): /gm config orientation-channel and /gm traits"
```

---

### Task 8: Orientation greeter (guildMemberAdd + Begin button)

**Files:**
- Create: `src/discord/orientation.ts` (greeter half; wizard added in Task 9)
- Create: `src/events/guildMemberAdd.ts`

**Interfaces:**
- Consumes: `getOrientationChannelId` (config).
- Produces:
  - `greetNewMember(member: GuildMember): Promise<void>` — if an orientation channel is configured, posts a welcome mentioning the member with a **Begin Orientation** button (customId `orientation:begin`). Best-effort.
  - A `guildMemberAdd` `BotEvent` calling `greetNewMember`.

Adapter task — verify via build/lint + suite green; manual join test.

- [ ] **Step 1: Implement the greeter**

Create `src/discord/orientation.ts`:

```ts
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  type GuildMember,
} from 'discord.js';
import { getOrientationChannelId } from '../db/repositories/config.js';
import { getDb } from '../db/connection.js';

export const BEGIN_BUTTON_ID = 'orientation:begin';

export async function greetNewMember(member: GuildMember): Promise<void> {
  const db = getDb(member.guild.id);
  const channelId = getOrientationChannelId(db);
  if (!channelId) return;
  const channel = await member.client.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const button = new ButtonBuilder().setCustomId(BEGIN_BUTTON_ID).setLabel('Begin Orientation').setStyle(ButtonStyle.Primary);
  await channel.send({
    content: `Welcome, <@${member.id}>. When you're ready, begin your orientation.`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  }).catch(() => {});
}
```

- [ ] **Step 2: Implement the event**

Create `src/events/guildMemberAdd.ts`:

```ts
import { Events, type GuildMember } from 'discord.js';
import type { BotEvent } from '../lib/loadEvents.js';
import { greetNewMember } from '../discord/orientation.js';

const guildMemberAdd: BotEvent = {
  name: Events.GuildMemberAdd,
  async execute(...args: unknown[]) {
    const member = args[0] as GuildMember;
    if (member.user.bot) return;
    await greetNewMember(member);
  },
};

export default guildMemberAdd;
```

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: with an orientation channel configured, a new (non-bot) join posts the welcome + Begin button.

- [ ] **Step 4: Commit**

```bash
git add src/discord/orientation.ts src/events/guildMemberAdd.ts
git commit -m "feat(onboarding): orientation greeter + guildMemberAdd Begin button"
```

---

### Task 9: The orientation wizard (rules → age → traits → modal → create)

**Files:**
- Modify: `src/discord/orientation.ts` (add `runOrientation`)
- Modify: `src/events/interactionCreate.ts` (route the persistent `orientation:begin` button)

**Interfaces:**
- Consumes: `registerCharacter` (register.ts), `listSpecies`/`getTraitOptions` (species/config), `setCharacterNickname` (identity), `makeVisibilityFns` (visibility), `refreshPresence` (presenceDisplay), `recordDiscovery` (discovery).
- Produces: `runOrientation(interaction: ButtonInteraction): Promise<void>` — the full ephemeral wizard, launched from the Begin button.

Adapter task — no unit test; verify via build/lint + suite green + manual walkthrough. The wizard choreography (all on the SAME ephemeral interaction chain, so no extra router wiring beyond the Begin button):

1. On Begin (`ButtonInteraction`): `reply` ephemerally with the **Rules** text + an "I Agree" button (customId `orientation:rules`).
2. Collect that button (`awaitMessageComponent` on the ephemeral reply, filtered to the user, 5-min timeout) → `update` to the **Age consent** text + an "I Confirm" button (`orientation:age`).
3. Collect → `update` to a single message holding four string-select menus (species from `listSpecies`; pronouns/origin/demeanor from `getTraitOptions`) each in its own action row, plus a "Continue" button (`orientation:continue`) in the fifth row. Track each select's chosen value as the user picks (each select `collect` updates local state and `deferUpdate`s).
4. On Continue (`ButtonInteraction`, NOT yet deferred): `showModal` a modal (customId `orientation:modal`) with three text inputs — **name** (short, required), **bio** (paragraph, optional), **portrait URL** (short, optional). Then `interaction.awaitModalSubmit({ time: 300_000, filter })`.
5. On modal submit: read the text inputs + the tracked select values; call `registerCharacter(db, { userId, name, species, now: Date.now(), profile: { bio, pronouns, origin, demeanor, portraitUrl } }, Math.random)`. If `!ok`, `modalInteraction.reply` ephemerally with the reason. If ok: grant view + `recordDiscovery` + `refreshPresence` at `spawnId` (same as `register.ts` does), call `setCharacterNickname(member, name)`, then `modalInteraction.reply` ephemerally with a welcome + the character sheet summary (reuse `buildCharacterSheet` → the shared embed builder from Task 10).

Guards: if the user already has an active character, the Begin handler replies "You already have a character." and stops. Every `await*Component`/`awaitModalSubmit` is wrapped so a timeout edits the ephemeral message to "Orientation timed out — run it again from #orientation." and returns.

- [ ] **Step 1: Implement `runOrientation`** in `src/discord/orientation.ts` following the choreography above. Use `member = interaction.member as GuildMember` (fall back to `interaction.guild.members.fetch(interaction.user.id)` if it's an APIInteractionGuildMember). Resolve `db = getDb(interaction.guildId!)`. Keep the select-value state in local `let` variables updated by each select's collector.

- [ ] **Step 2: Route the Begin button** in `src/events/interactionCreate.ts`. After the autocomplete block and before `if (!interaction.isChatInputCommand()) return;`, add:

```ts
    if (interaction.isButton() && interaction.customId === BEGIN_BUTTON_ID && interaction.guildId) {
      await runOrientation(interaction);
      return;
    }
```

Add the import:

```ts
import { BEGIN_BUTTON_ID, runOrientation } from '../discord/orientation.js';
```

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green (the existing `interactionCreate.test.ts` must still pass — do not change the command-defer path).

- [ ] **Step 4: Manual walkthrough** (dev bot): click Begin → Agree → Confirm → pick species + traits → Continue → fill name/bio/portrait → submit → character created, nickname set, welcome sheet shown; re-running Begin says you already have a character; letting a step time out shows the timeout message.

- [ ] **Step 5: Commit**

```bash
git add src/discord/orientation.ts src/events/interactionCreate.ts
git commit -m "feat(onboarding): orientation wizard (rules/age/traits/modal) creates character"
```

---

### Task 10: `/character` sheet + Edit button

**Files:**
- Create: `src/commands/character.ts`
- Create: `src/discord/characterSheet.ts` (shared embed builder, reused by Task 9's summary)

**Interfaces:**
- Consumes: `buildCharacterSheet`, `editCharacter` (world/character); `getCharacterProfile` (players) for prefilling the edit modal.
- Produces:
  - `characterEmbed(sheet: CharacterSheet): EmbedBuilder` in `characterSheet.ts`.
  - `/character` command: renders the embed + an "Edit Character" button; the button shows a modal (name/bio/portrait — species omitted, it's locked; traits editable via selects shown after, or keep the modal to name/bio/portrait and note traits are set at registration for now) → `editCharacter` → re-render.

Adapter task — verify via build/lint + suite green + manual.

- [ ] **Step 1: Shared embed builder** — create `src/discord/characterSheet.ts`:

```ts
import { EmbedBuilder } from 'discord.js';
import type { CharacterSheet } from '../types.js';

export function characterEmbed(sheet: CharacterSheet): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(sheet.name)
    .setDescription(sheet.bio ?? '*No bio yet.*')
    .addFields(
      { name: 'Species', value: sheet.species, inline: true },
      { name: 'Pronouns', value: sheet.pronouns ?? '—', inline: true },
      { name: 'Origin', value: sheet.origin ?? '—', inline: true },
      { name: 'Demeanor', value: sheet.demeanor ?? '—', inline: true },
      { name: 'Credits', value: String(sheet.balance), inline: true },
      { name: 'Location', value: sheet.locationName ?? 'In transit', inline: true },
    );
  if (sheet.portraitUrl) embed.setThumbnail(sheet.portraitUrl);
  return embed;
}
```

- [ ] **Step 2: `/character` command** — create `src/commands/character.ts`: a `Command` whose `execute` builds the sheet via `buildCharacterSheet` (reply "You have not registered a character yet." if null), `editReply`s the `characterEmbed` plus an "Edit Character" button (customId `character:edit`). Collect the button on the ephemeral reply (`awaitMessageComponent`, 5-min, filtered to the user) → `showModal` (name/bio/portrait text inputs prefilled from the current sheet) → `awaitModalSubmit` → `editCharacter(db, userId, { name, bio, portraitUrl })` → re-render the embed via `editReply`. Since the command is auto-deferred, the Edit button (a component interaction) is what shows the modal — correct.

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green.

- [ ] **Step 4: Manual** (dev bot): `/character` shows the sheet; Edit updates name/bio/portrait and re-renders; species is never editable.

- [ ] **Step 5: Commit**

```bash
git add src/commands/character.ts src/discord/characterSheet.ts
git commit -m "feat(onboarding): /character sheet with Edit button"
```

---

## Self-review (completed)

- **Spec coverage (§2):** orientation channel + Begin button (Task 8); ephemeral wizard rules→age→registry (Task 9); core (name, species) + freeform bio + MC traits (Tasks 2,9 — species/traits via selects, name/bio/portrait via modal, per the modal-is-text-only constraint); portrait field (Tasks 1,5,9,10); 1000 starter grant (Tasks 2,4); nickname sync (Task 6,9); species locked after registration (Tasks 3,5 — species is never an accepted edit field); `/character` sheet + Edit button (Task 10); trait lists GM-configurable (Tasks 2,7); one character per ID preserved (existing `registerCharacter` guard). **No gaps.**
- **Modal constraint honored:** no select menu is ever placed in a modal; traits/species use string-selects in messages, name/bio/portrait use modal text inputs (Tasks 9,10).
- **Router safety:** only the persistent `orientation:begin` button is added to `interactionCreate`; the command-defer path is untouched, so `interactionCreate.test.ts` stays green (Task 9 Step 3). Modals are always shown from a not-yet-deferred component interaction (Continue button, Edit button), never from a deferred slash command.
- **Type consistency:** `setCharacterProfile` field shape (Task 3) is reused verbatim by `registerCharacter.profile` (Task 4) and `editCharacter` (Task 5); `CharacterSheet` (Task 5) is consumed by `characterEmbed` (Task 10) and the wizard summary (Task 9).
- **Adapter tasks (6–10)** are Discord glue with no pure-core unit surface; each is gated by build + lint + full-suite-green + a concrete manual walkthrough, matching the repo convention that discord.js adapters are not unit-tested.

## Verification (end of phase)

- `npm test` green; `npm run build` + `npm run lint` clean.
- Manual smoke: configure `/gm config orientation-channel`; join with a fresh account → greeted; Begin → full wizard → character created with 1000 credits, nickname set, sheet shown; `/character` shows and edits; species never editable; timeouts handled; re-registration blocked.
