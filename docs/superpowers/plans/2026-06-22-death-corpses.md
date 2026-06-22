# Death & Corpses (Phase 4A-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reusable death foundation: dying moves a character's whole inventory onto a corpse left at the death spot and respawns them empty at a configured respawn point; `/loot` recovers items from corpses.

**Architecture:** A new `'corpse'` holder type so corpse contents reuse the Phase 3A `inventory_stacks`/`item_instances` tables + `moveStack`/`moveInstanceBetween` primitives; a `corpses` table + repo; a pure `world/death.ts` (`killPlayer`, `corpseContents`, `lootItem`); thin `/loot` and `/gm kill`/`/gm config respawn` commands. `killPlayer` is pure DB and returns location ids so the command layer does the Discord channel-view swap.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` must NOT import discord.js. Time injected as `now: number`; no `Date.now()`/`Math.random()` in those modules.
- A corpse is a holder: its contents live in `inventory_stacks`/`item_instances` with `holder_type = 'corpse'`, `holder_id = String(corpseId)`. Reuse the 3A move primitives for ALL corpse item movement — never move items by hand.
- `killPlayer` is atomic: corpse-create + full-inventory-move + relocate run in one `db.transaction`. It does NOT set `imprisoned`. It returns `{ corpseId, fromLocationId, respawnLocationId }`; the command layer swaps channel views.
- Respawn point = `respawn_location_id ?? spawn_location_id`; if neither is set, `killPlayer` rejects (mutating nothing).
- Unique items gain `died` (on death) / `looted` (on loot) history events. Component values (corpse id, item ref) are re-validated server-side.
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) corpses table
    repositories/
      corpses.ts                    (new) corpse rows
      config.ts                     (modify) respawn_location_id accessors
  world/
    death.ts                        (new) killPlayer / corpseContents / lootItem
  commands/
    loot.ts                         (new) /loot
    gm.ts                           (modify) /gm kill, /gm config respawn
  types.ts                          (modify) Holder += 'corpse'; CorpseRow
README.md                          (modify) Death & Corpses section
```

---

### Task 1: Corpse holder type + corpses table + repository

**Files:**
- Modify: `src/db/schema.ts`, `src/types.ts`
- Create: `src/db/repositories/corpses.ts`
- Test: `src/db/repositories/corpses.test.ts`

**Interfaces:**
- Produces (types): `Holder = { type: 'player' | 'location' | 'corpse'; id: string }` (extended); `CorpseRow { id: number; location_id: string; owner_id: string; died_at: number }`.
- Produces (repo): `createCorpse(db, { location_id, owner_id, died_at }): number` (new id), `getCorpse(db, id): CorpseRow | undefined`, `listCorpsesAt(db, locationId): CorpseRow[]`, `deleteCorpse(db, id)`.

- [ ] **Step 1: Append the table to the SCHEMA string in `src/db/schema.ts`**

```sql
CREATE TABLE IF NOT EXISTS corpses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  died_at INTEGER NOT NULL
);
```

- [ ] **Step 2: Extend `Holder` and add `CorpseRow` in `src/types.ts`**

Change the existing `Holder` interface/type to include `'corpse'`:
```ts
export interface Holder { type: 'player' | 'location' | 'corpse'; id: string; }
```
Add:
```ts
export interface CorpseRow { id: number; location_id: string; owner_id: string; died_at: number; }
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/corpses.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createCorpse, deleteCorpse, getCorpse, listCorpsesAt } from './corpses.js';
import { defineItem } from './itemDefs.js';
import { giveItem, holderContents } from '../../world/inventory.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('corpses repo', () => {
  it('creates, reads, lists by location, and deletes', () => {
    const db = freshDb();
    const id = createCorpse(db, { location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    expect(typeof id).toBe('number');
    expect(getCorpse(db, id)).toMatchObject({ location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    createCorpse(db, { location_id: 'loc1', owner_id: 'u2', died_at: 200 });
    createCorpse(db, { location_id: 'other', owner_id: 'u3', died_at: 300 });
    expect(listCorpsesAt(db, 'loc1')).toHaveLength(2);
    deleteCorpse(db, id);
    expect(getCorpse(db, id)).toBeUndefined();
  });
  it('supports corpse as an item holder (3A tables reused)', () => {
    const db = freshDb();
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    const id = createCorpse(db, { location_id: 'loc1', owner_id: 'u1', died_at: 100 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 5, 0);
    expect(holderContents(db, { type: 'corpse', id: String(id) }).stacks).toEqual([{ itemId: 'ore', quantity: 5, name: 'Ore', rarity: 'common' }]);
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/corpses.test.ts`
Expected: FAIL — cannot find module `./corpses.js`.

- [ ] **Step 5: Implement `src/db/repositories/corpses.ts`**

```ts
import type { CorpseRow, Db } from '../../types.js';

export function createCorpse(db: Db, row: { location_id: string; owner_id: string; died_at: number }): number {
  const info = db
    .prepare('INSERT INTO corpses (location_id, owner_id, died_at) VALUES (?, ?, ?)')
    .run(row.location_id, row.owner_id, row.died_at);
  return Number(info.lastInsertRowid);
}

export function getCorpse(db: Db, id: number): CorpseRow | undefined {
  return db.prepare('SELECT * FROM corpses WHERE id = ?').get(id) as CorpseRow | undefined;
}

export function listCorpsesAt(db: Db, locationId: string): CorpseRow[] {
  return db.prepare('SELECT * FROM corpses WHERE location_id = ? ORDER BY died_at').all(locationId) as CorpseRow[];
}

export function deleteCorpse(db: Db, id: number): void {
  db.prepare('DELETE FROM corpses WHERE id = ?').run(id);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/corpses.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Build, lint, commit**

Run: `npm run build && npm run lint` (the `Holder` extension must not break existing holder uses).
```bash
git add src/db/schema.ts src/types.ts src/db/repositories/corpses.ts src/db/repositories/corpses.test.ts
git commit -m "feat: add corpse holder type, corpses table, and repository"
```

---

### Task 2: `killPlayer`

**Files:**
- Modify: `src/db/repositories/config.ts`
- Create: `src/world/death.ts`
- Test: `src/world/death.test.ts`

**Interfaces:**
- Produces (config): `getRespawnLocationId(db): string | undefined`, `setRespawnLocationId(db, id): void`.
- Produces (death): `killPlayer(db, userId, now): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string }`.
- Consumes: `getPlayer`/`setPlayerLocation` (players); `getSpawnLocationId` (config); `createCorpse` (corpses); `holderContents`/`moveStack`/`moveInstanceBetween` (inventory).

- [ ] **Step 1: Add the respawn config accessors to `src/db/repositories/config.ts`**

```ts
export const getRespawnLocationId = (db: Db) => getConfig(db, 'respawn_location_id');
export const setRespawnLocationId = (db: Db, id: string) => setConfig(db, 'respawn_location_id', id);
```
(Match the arrow-export style used by `getSpawnLocationId`/`setSpawnLocationId` in this file.)

- [ ] **Step 2: Write the failing test** in `src/world/death.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setRespawnLocationId } from '../db/repositories/config.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem, holderContents } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { killPlayer } from './death.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'field', planet: 'P', place: 'field', name: 'Field', now: 0 });
  upsertLocation(db, { id: 'medbay', planet: 'P', place: 'medbay', name: 'Medbay', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  setRespawnLocationId(db, 'medbay');
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'field', now: 0 });
  return db;
}

describe('killPlayer', () => {
  it('moves all items onto a corpse and respawns the player (not imprisoned)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 0);
    const swordId = createInstance(db, 'sword', 'player', 'u1', '[]');
    const r = killPlayer(db, 'u1', 700);
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ fromLocationId: 'field', respawnLocationId: 'medbay' });
    // player emptied + relocated, not imprisoned
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    expect(getPlayer(db, 'u1')).toMatchObject({ current_location_id: 'medbay', imprisoned: 0 });
    // corpse at the death location holds the items
    const corpses = listCorpsesAt(db, 'field');
    expect(corpses).toHaveLength(1);
    expect(corpses[0].id).toBe(r.corpseId);
    expect(getStack(db, 'corpse', String(r.corpseId), 'ore')?.quantity).toBe(5);
    expect(getInstance(db, swordId)).toMatchObject({ holder_type: 'corpse', holder_id: String(r.corpseId) });
    expect(JSON.parse(getInstance(db, swordId)!.history)).toEqual([{ event: 'died', at: 700 }]);
  });
  it('falls back to spawn_location_id when respawn is unset', () => {
    const db = world();
    db.prepare("DELETE FROM config WHERE key = 'respawn_location_id'").run();
    setSpawnLocationId(db, 'medbay');
    expect(killPlayer(db, 'u1', 1).respawnLocationId).toBe('medbay');
  });
  it('rejects (mutating nothing) when no respawn point is configured', () => {
    const db = world();
    db.prepare("DELETE FROM config WHERE key = 'respawn_location_id'").run();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0);
    expect(killPlayer(db, 'u1', 1).ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3);
    expect(listCorpsesAt(db, 'field')).toHaveLength(0);
  });
  it('rejects a player with no current location (mid-transit)', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(killPlayer(db, 'u1', 1).ok).toBe(false);
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- src/world/death.test.ts`
Expected: FAIL — cannot find module `./death.js`.

- [ ] **Step 4: Implement `src/world/death.ts`**

```ts
import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { getRespawnLocationId, getSpawnLocationId } from '../db/repositories/config.js';
import { createCorpse } from '../db/repositories/corpses.js';
import { holderContents, moveInstanceBetween, moveStack } from './inventory.js';
import type { Db, Holder } from '../types.js';

export function killPlayer(
  db: Db,
  userId: string,
  now: number,
): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'No living character to kill here.' };
  }
  const respawn = getRespawnLocationId(db) ?? getSpawnLocationId(db);
  if (!respawn) return { ok: false, reason: 'No respawn point is configured.' };

  const from = player.current_location_id;
  let corpseId = 0;
  db.transaction(() => {
    corpseId = createCorpse(db, { location_id: from, owner_id: userId, died_at: now });
    const corpse: Holder = { type: 'corpse', id: String(corpseId) };
    const playerHolder: Holder = { type: 'player', id: userId };
    const contents = holderContents(db, playerHolder);
    for (const s of contents.stacks) moveStack(db, playerHolder, corpse, s.itemId, s.quantity);
    for (const i of contents.instances) moveInstanceBetween(db, i.instanceId, playerHolder, corpse, 'died', now);
    setPlayerLocation(db, userId, respawn);
  })();
  return { ok: true, corpseId, fromLocationId: from, respawnLocationId: respawn };
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- src/world/death.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/db/repositories/config.ts src/world/death.ts src/world/death.test.ts
git commit -m "feat: add killPlayer (inventory to corpse, respawn)"
```

---

### Task 3: `corpseContents` + `lootItem`

**Files:**
- Modify: `src/world/death.ts` (append)
- Test: `src/world/lootCorpse.test.ts`

**Interfaces:**
- Consumes: `getPlayer` (players); `getCorpse`/`deleteCorpse` (corpses); `holderContents`/`moveStack`/`moveInstanceBetween` (inventory); `TradeItem` (types).
- Produces: `corpseContents(db, corpseId)` (= `holderContents` of the corpse holder); `lootItem(db, userId, corpseId, ref: TradeItem, now): { ok: boolean; reason?: string }`.

- [ ] **Step 1: Write the failing test** in `src/world/lootCorpse.test.ts`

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
import { createCorpse, getCorpse } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from './death.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'field', planet: 'P', place: 'field', name: 'Field', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'looter', characterName: 'L', species: 's', locationId: 'field', now: 0 });
  return db;
}

describe('lootItem', () => {
  it('moves a stack from the corpse to a co-located looter', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 4, 0);
    expect(lootItem(db, 'looter', id, { kind: 'stack', itemId: 'ore', qty: 2 }, 9).ok).toBe(true);
    expect(getStack(db, 'player', 'looter', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'corpse', String(id), 'ore')?.quantity).toBe(2);
  });
  it('loots a unique instance with looted history and deletes the emptied corpse', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    const swordId = createInstance(db, 'sword', 'corpse', String(id), '[]');
    expect(lootItem(db, 'looter', id, { kind: 'instance', instanceId: swordId }, 9).ok).toBe(true);
    expect(getInstance(db, swordId)).toMatchObject({ holder_type: 'player', holder_id: 'looter' });
    expect(JSON.parse(getInstance(db, swordId)!.history)).toEqual([{ event: 'looted', at: 9 }]);
    expect(getCorpse(db, id)).toBeUndefined(); // corpse emptied → removed
  });
  it('rejects when the looter is not at the corpse location', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 1, 0);
    setPlayerLocation(db, 'looter', 'elsewhere');
    expect(lootItem(db, 'looter', id, { kind: 'stack', itemId: 'ore', qty: 1 }, 9).ok).toBe(false);
  });
  it('corpseContents reflects the corpse holdings', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 3, 0);
    expect(corpseContents(db, id).stacks).toEqual([{ itemId: 'ore', quantity: 3, name: 'Ore', rarity: 'common' }]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/lootCorpse.test.ts`
Expected: FAIL — `corpseContents`/`lootItem` not exported.

- [ ] **Step 3: Append to `src/world/death.ts`**

Add to the import block (merge): `getCorpse, deleteCorpse` from `'../db/repositories/corpses.js'` (the file already imports `createCorpse` from there); add `TradeItem` to the `'../types.js'` type import.
```ts
export function corpseContents(db: Db, corpseId: number) {
  return holderContents(db, { type: 'corpse', id: String(corpseId) });
}

export function lootItem(db: Db, userId: string, corpseId: number, ref: TradeItem, now: number): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'You must be at a location to loot.' };
  }
  const corpse = getCorpse(db, corpseId);
  if (!corpse || corpse.location_id !== player.current_location_id) {
    return { ok: false, reason: 'There is no such corpse here.' };
  }
  const corpseHolder: Holder = { type: 'corpse', id: String(corpseId) };
  const playerHolder: Holder = { type: 'player', id: userId };
  const result = ref.kind === 'stack'
    ? moveStack(db, corpseHolder, playerHolder, ref.itemId, ref.qty)
    : moveInstanceBetween(db, ref.instanceId, corpseHolder, playerHolder, 'looted', now);
  if (!result.ok) return result;
  const left = holderContents(db, corpseHolder);
  if (left.stacks.length === 0 && left.instances.length === 0) deleteCorpse(db, corpseId);
  return { ok: true };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/lootCorpse.test.ts src/world/death.test.ts`
Expected: PASS (loot 4 + death 4).

- [ ] **Step 5: Commit**

```bash
git add src/world/death.ts src/world/lootCorpse.test.ts
git commit -m "feat: add corpseContents and lootItem"
```

---

### Task 4: `/loot` command

**Files:**
- Create: `src/commands/loot.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `listCorpsesAt`, `corpseContents`, `lootItem`, `Command`, discord.js components.
- Produces: default-exported `Command` for `/loot`.

- [ ] **Step 1: Implement `src/commands/loot.ts`**

(Two-step ephemeral select: pick a corpse present, then pick an item from it — mirror `src/commands/charter.ts`'s `awaitMessageComponent` flow and `src/commands/drop.ts`'s value encoding `stack:<itemId>` / `instance:<instanceId>`. `lootItem` re-validates server-side. No unit test, like other commands.)
```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from '../world/death.js';
import type { Command } from '../types.js';

const loot: Command = {
  data: new SlashCommandBuilder().setName('loot').setDescription('Loot a corpse at your location.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to loot.', ephemeral: true });
      return;
    }
    const corpses = listCorpsesAt(db, player.current_location_id);
    if (corpses.length === 0) {
      await interaction.reply({ content: 'There is nothing to loot here.', ephemeral: true });
      return;
    }
    const corpseSelect = new StringSelectMenuBuilder().setCustomId('loot:corpse').setPlaceholder('Loot which remains?')
      .addOptions(corpses.slice(0, 25).map((c) => ({ label: `Remains of ${getPlayer(db, c.owner_id)?.character_name ?? c.owner_id}`, value: String(c.id) })));
    await interaction.reply({ content: 'Choose a corpse:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(corpseSelect)] });
    const reply = await interaction.fetchReply();
    const corpsePick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!corpsePick) { await interaction.editReply({ content: 'Looting cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await corpsePick.deferUpdate();
    const corpseId = Number(corpsePick.values[0]);

    const { stacks, instances } = corpseContents(db, corpseId);
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) { await interaction.editReply({ content: 'That corpse is empty.', components: [] }); return; }
    const itemSelect = new StringSelectMenuBuilder().setCustomId('loot:item').setPlaceholder('Take what?').addOptions(options.slice(0, 25));
    await interaction.editReply({ content: 'Choose an item to take:', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(itemSelect)] });
    const itemPick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!itemPick) { await interaction.editReply({ content: 'Looting cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await itemPick.deferUpdate();
    const [kind, ref] = itemPick.values[0].split(':');
    const result = kind === 'instance'
      ? lootItem(db, userId, corpseId, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : lootItem(db, userId, corpseId, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
    await interaction.editReply({ content: result.ok ? 'You take it from the remains.' : `Cannot loot: ${result.reason}`, components: [] });
  },
};

export default loot;
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests pass. (If the `Command.execute` interaction type needs an explicit annotation, match `src/commands/charter.ts`.)

- [ ] **Step 3: Commit**

```bash
git add src/commands/loot.ts
git commit -m "feat: add /loot command"
```

---

### Task 5: `/gm kill` + `/gm config respawn` + docs

**Files:**
- Modify: `src/commands/gm.ts`, `README.md`

**Interfaces:**
- Consumes: `killPlayer` (death); `setRespawnLocationId` (config); `buildMovementDeps` (for the view swap).

- [ ] **Step 1: Add the builder options in `src/commands/gm.ts`**

Read `src/commands/gm.ts` first. Add a top-level `kill` subcommand (alongside `backup`/`grant`):
```ts
    .addSubcommand((s) => s.setName('kill').setDescription('Kill a player (drops their inventory as a corpse)')
      .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true)))
```
And add a `respawn` subcommand to the existing `config` subcommand group (where `spawn`/`error-channel`/`gm-role` live):
```ts
        .addSubcommand((s) => s.setName('respawn').setDescription('Set the death respawn location')
          .addChannelOption((o) => o.setName('location').setDescription('Respawn location').setRequired(true)))
```

- [ ] **Step 2: Add the dispatch in `src/commands/gm.ts`**

Add imports (merge where the path exists): `import { killPlayer } from '../world/death.js';`; `setRespawnLocationId` from `'../db/repositories/config.js'` (merge into the existing config import). `buildMovementDeps` is already imported (used by `/gm move`).
In the `config` group dispatch, add the `respawn` branch. The existing config dispatch ends in a **bare `else`** for `gm-role` (`... else setGmRoleId(...)`), so you MUST insert the `respawn` branch as an `else if` BEFORE that bare `else` — otherwise `/gm config respawn` falls through to the gm-role handler:
```ts
        else if (sub === 'respawn') setRespawnLocationId(db, interaction.options.getChannel('location', true).id);
        else setGmRoleId(db, interaction.options.getRole('role', true).id);
```
(I.e. the new `else if (sub === 'respawn')` line goes immediately above the pre-existing `else setGmRoleId(...)` line — match that file's actual `spawn`/`error-channel`/`gm-role` shape.)
Add the top-level `kill` branch alongside `backup`/`grant`:
```ts
    } else if (sub === 'kill') {
      const target = interaction.options.getUser('player', true);
      const result = killPlayer(db, target.id, Date.now());
      if (!result.ok) {
        message = `Cannot kill: ${result.reason}`;
      } else {
        const deps = buildMovementDeps(interaction.client, db);
        if (result.fromLocationId) await deps.revokeView(target.id, result.fromLocationId);
        if (result.respawnLocationId) await deps.grantView(target.id, result.respawnLocationId);
        message = `${target} has died. Their corpse lies where they fell.`;
      }
    }
```

- [ ] **Step 3: Update `README.md`** — add a "Death & Corpses (Phase 4A-1)" section consistent with the existing per-phase sections:

```markdown
### Death & Corpses (Phase 4A-1)

When a character dies, everything they were carrying is left on their **corpse** where they
fell, and they respawn empty at the medbay (a GM-set respawn point). Anyone who reaches the
corpse can `/loot` it — so trek back for your own gear before a rival strips it. (Encounters
in a later slice are what actually kill you; for now a GM can.)

**GM setup:** `/gm config respawn location:<chan>` sets where the dead reappear (falls back to
the spawn location); `/gm kill player:<user>` kills a player (useful for testing). Corpses
persist until looted empty.
```

- [ ] **Step 4: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm kill and /gm config respawn, document death"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/loot` and the new `/gm kill` / `/gm config
respawn` subcommands with Discord.

## Phase 4A-1 acceptance

- A GM sets a respawn point (`/gm config respawn`) and can kill a player (`/gm kill`).
- Death moves the dying player's whole inventory (stacks + unique instances, with a `died`
  history event) onto a corpse at the death location and relocates them (not imprisoned) to the
  respawn point — atomically; rejected cleanly when no respawn is configured or the player is
  mid-transit.
- `/loot` recovers items from corpses at the player's location (any owner); an emptied corpse is
  removed; unique items gain a `looted` history event.
- Corpses reuse the 3A holder model (`holder_type='corpse'`) — no parallel inventory system; the
  corpse is the resurrection seam (no decay/revive this slice).
- All death/loot logic is unit-tested against in-memory SQLite; commands are thin adapters. No
  new timers.
```
