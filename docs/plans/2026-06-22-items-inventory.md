# Items & Inventory (Phase 3A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build loxbot's item foundation — a GM item catalog, hybrid items (fungible stacks AND unique instanced items with a history log), a unified player/location holder model with `/inventory`, `/drop`, `/pickup`, and GM give/take.

**Architecture:** Three repositories (`itemDefs`, `inventoryStacks`, `itemInstances`) + a pure `world/inventory.ts` operations module (give/take/drop/pickup/holderContents, no discord.js, time injected) + thin commands. Drop/pickup move items between holders inside a `db.transaction`. Same pure-core + injected-adapter + repository pattern as every prior slice.

**Tech Stack:** TypeScript (ESM/NodeNext), discord.js v14, better-sqlite3, Vitest.

## Global Constraints

- Node >= 18. discord.js v14. ESM with NodeNext: **every relative import includes the `.js` extension**.
- `src/world/*` and `src/db/*` modules must NOT import discord.js. Time is injected (`now: number`); no `Date.now()`/`Math.random()` in pure modules. Unique instance ids are SQLite **autoincrement** rowids.
- A **holder** is `(holder_type, holder_id)` where holder_type is `'player'` or `'location'`. Player inventories and location "ground" stockpiles share the stack/instance tables.
- Items are **hybrid**: `item_defs.is_unique = 0` → fungible (stacks, `quantity`, optional `max_stack`); `is_unique = 1` → instanced (one `item_instances` row each, JSON `history` log).
- Fungible invariant: never leave a zero/negative stack row (delete at ≤ 0); takes reject when insufficient; gives reject if `max_stack > 0` and the result would exceed it.
- Drop/pickup require the player to have a `current_location_id`; both writes happen inside one `db.transaction`.
- Seams only (not wired this slice): `kind='fuel'` (3F), `value` (3E), `giveItem` deposit point (3B/loot), move-primitive + history (3C).
- SQLite is the source of truth; the build excludes `*.test.ts`. TDD: failing test first. Commit per task. No unused imports.

---

## File Structure

```
src/
  db/
    schema.ts                       (modify) item_defs, inventory_stacks, item_instances tables
    repositories/
      itemDefs.ts                   (new) catalog
      inventoryStacks.ts            (new) fungible stacks per holder
      itemInstances.ts              (new) unique instances per holder + history
  world/
    inventory.ts                    (new) giveItem/takeItem/holderContents/appendHistory; drop/pickup
  commands/
    inventory.ts                    (new) /inventory
    drop.ts                         (new) /drop
    pickup.ts                       (new) /pickup
    gm.ts                           (modify) /gm item define|remove|list|give|take
  types.ts                          (modify) ItemDefRow, StackRow, InstanceRow, Holder
README.md                          (modify) Items section
```

---

### Task 1: Schema + item types + item-defs repository

**Files:**
- Modify: `src/db/schema.ts`
- Modify: `src/types.ts`
- Create: `src/db/repositories/itemDefs.ts`
- Test: `src/db/repositories/itemDefs.test.ts`

**Interfaces:**
- Produces: in `src/types.ts` — `ItemDefRow { id, name, description, rarity, value, kind, is_unique: 0|1, max_stack }`, `StackRow { holder_type, holder_id, item_id, quantity }`, `InstanceRow { instance_id, item_id, holder_type, holder_id, history }`, `Holder { type: 'player' | 'location'; id: string }`. In `itemDefs.ts` — `defineItem(db, row: ItemDefRow)` (upsert by id), `getItemDef(db, id)`, `listItemDefs(db)`, `removeItemDef(db, id)`.

- [ ] **Step 1: Add the three tables to `src/db/schema.ts`** (append to the SCHEMA string)

```sql
CREATE TABLE IF NOT EXISTS item_defs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT 'common',
  value INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'material',
  is_unique INTEGER NOT NULL DEFAULT 0,
  max_stack INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inventory_stacks (
  holder_type TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (holder_type, holder_id, item_id)
);
CREATE TABLE IF NOT EXISTS item_instances (
  instance_id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  holder_type TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  history TEXT NOT NULL DEFAULT '[]'
);
```

- [ ] **Step 2: Add types to `src/types.ts`** (keep imports at top)

```ts
export interface ItemDefRow {
  id: string;
  name: string;
  description: string;
  rarity: string;
  value: number;
  kind: string;
  is_unique: 0 | 1;
  max_stack: number;
}
export interface StackRow { holder_type: string; holder_id: string; item_id: string; quantity: number; }
export interface InstanceRow { instance_id: number; item_id: string; holder_type: string; holder_id: string; history: string; }
export interface Holder { type: 'player' | 'location'; id: string; }
```

- [ ] **Step 3: Write the failing test** in `src/db/repositories/itemDefs.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { defineItem, getItemDef, listItemDefs, removeItemDef } from './itemDefs.js';
import type { ItemDefRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const ore: ItemDefRow = { id: 'iron_ore', name: 'Iron Ore', description: 'Raw iron.', rarity: 'common', value: 5, kind: 'material', is_unique: 0, max_stack: 99 };

describe('itemDefs repo', () => {
  it('defines, reads, and lists item defs', () => {
    const db = freshDb();
    defineItem(db, ore);
    expect(getItemDef(db, 'iron_ore')).toMatchObject({ name: 'Iron Ore', value: 5, is_unique: 0, max_stack: 99 });
    expect(listItemDefs(db)).toHaveLength(1);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    defineItem(db, ore);
    defineItem(db, { ...ore, value: 9, is_unique: 1 });
    expect(getItemDef(db, 'iron_ore')).toMatchObject({ value: 9, is_unique: 1 });
    expect(listItemDefs(db)).toHaveLength(1);
  });
  it('removes a def', () => {
    const db = freshDb();
    defineItem(db, ore);
    removeItemDef(db, 'iron_ore');
    expect(getItemDef(db, 'iron_ore')).toBeUndefined();
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- src/db/repositories/itemDefs.test.ts`
Expected: FAIL — cannot find module `./itemDefs.js`.

- [ ] **Step 5: Implement `src/db/repositories/itemDefs.ts`**

```ts
import type { Db, ItemDefRow } from '../../types.js';

export function defineItem(db: Db, row: ItemDefRow): void {
  db.prepare(
    `INSERT INTO item_defs (id, name, description, rarity, value, kind, is_unique, max_stack)
     VALUES (@id, @name, @description, @rarity, @value, @kind, @is_unique, @max_stack)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, description = excluded.description, rarity = excluded.rarity,
       value = excluded.value, kind = excluded.kind, is_unique = excluded.is_unique,
       max_stack = excluded.max_stack`,
  ).run(row);
}

export function getItemDef(db: Db, id: string): ItemDefRow | undefined {
  return db.prepare('SELECT * FROM item_defs WHERE id = ?').get(id) as ItemDefRow | undefined;
}

export function listItemDefs(db: Db): ItemDefRow[] {
  return db.prepare('SELECT * FROM item_defs ORDER BY id').all() as ItemDefRow[];
}

export function removeItemDef(db: Db, id: string): void {
  db.prepare('DELETE FROM item_defs WHERE id = ?').run(id);
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `npm test -- src/db/repositories/itemDefs.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts src/types.ts src/db/repositories/itemDefs.ts src/db/repositories/itemDefs.test.ts
git commit -m "feat: add item defs catalog (schema, types, repository)"
```

---

### Task 2: Inventory stacks repository (fungible)

**Files:**
- Create: `src/db/repositories/inventoryStacks.ts`
- Test: `src/db/repositories/inventoryStacks.test.ts`

**Interfaces:**
- Consumes: `Db`, `StackRow`.
- Produces: `getStack(db, holderType, holderId, itemId): StackRow | undefined`, `listStacks(db, holderType, holderId): StackRow[]`, `setStackQuantity(db, holderType, holderId, itemId, quantity)` (deletes the row when `quantity <= 0`, else upserts the absolute quantity).

- [ ] **Step 1: Write the failing test** in `src/db/repositories/inventoryStacks.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getStack, listStacks, setStackQuantity } from './inventoryStacks.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('inventoryStacks repo', () => {
  it('sets, reads, and lists stacks per holder', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'fuel_cell', 2);
    setStackQuantity(db, 'location', 'loc1', 'iron_ore', 9);
    expect(getStack(db, 'player', 'u1', 'iron_ore')?.quantity).toBe(5);
    expect(listStacks(db, 'player', 'u1').map((s) => s.item_id).sort()).toEqual(['fuel_cell', 'iron_ore']);
    expect(listStacks(db, 'location', 'loc1')).toHaveLength(1);
  });
  it('upserts the absolute quantity', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 8);
    expect(getStack(db, 'player', 'u1', 'iron_ore')?.quantity).toBe(8);
  });
  it('deletes the row when quantity drops to zero or below', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 0);
    expect(getStack(db, 'player', 'u1', 'iron_ore')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/inventoryStacks.test.ts`
Expected: FAIL — cannot find module `./inventoryStacks.js`.

- [ ] **Step 3: Implement `src/db/repositories/inventoryStacks.ts`**

```ts
import type { Db, StackRow } from '../../types.js';

export function getStack(db: Db, holderType: string, holderId: string, itemId: string): StackRow | undefined {
  return db
    .prepare('SELECT * FROM inventory_stacks WHERE holder_type = ? AND holder_id = ? AND item_id = ?')
    .get(holderType, holderId, itemId) as StackRow | undefined;
}

export function listStacks(db: Db, holderType: string, holderId: string): StackRow[] {
  return db
    .prepare('SELECT * FROM inventory_stacks WHERE holder_type = ? AND holder_id = ?')
    .all(holderType, holderId) as StackRow[];
}

export function setStackQuantity(db: Db, holderType: string, holderId: string, itemId: string, quantity: number): void {
  if (quantity <= 0) {
    db.prepare('DELETE FROM inventory_stacks WHERE holder_type = ? AND holder_id = ? AND item_id = ?').run(holderType, holderId, itemId);
    return;
  }
  db.prepare(
    `INSERT INTO inventory_stacks (holder_type, holder_id, item_id, quantity)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(holder_type, holder_id, item_id) DO UPDATE SET quantity = excluded.quantity`,
  ).run(holderType, holderId, itemId, quantity);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/inventoryStacks.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/inventoryStacks.ts src/db/repositories/inventoryStacks.test.ts
git commit -m "feat: add inventory stacks repository"
```

---

### Task 3: Item instances repository (unique)

**Files:**
- Create: `src/db/repositories/itemInstances.ts`
- Test: `src/db/repositories/itemInstances.test.ts`

**Interfaces:**
- Consumes: `Db`, `InstanceRow`.
- Produces: `createInstance(db, itemId, holderType, holderId, history): number` (returns the new `instance_id`), `getInstance(db, instanceId): InstanceRow | undefined`, `listInstances(db, holderType, holderId): InstanceRow[]`, `moveInstance(db, instanceId, holderType, holderId)`, `setInstanceHistory(db, instanceId, history)`, `deleteInstance(db, instanceId)`.

- [ ] **Step 1: Write the failing test** in `src/db/repositories/itemInstances.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  createInstance, deleteInstance, getInstance, listInstances, moveInstance, setInstanceHistory,
} from './itemInstances.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('itemInstances repo', () => {
  it('creates an instance and returns its id', () => {
    const db = freshDb();
    const id = createInstance(db, 'excalibur', 'player', 'u1', '[]');
    expect(typeof id).toBe('number');
    expect(getInstance(db, id)).toMatchObject({ item_id: 'excalibur', holder_type: 'player', holder_id: 'u1', history: '[]' });
  });
  it('lists instances by holder', () => {
    const db = freshDb();
    createInstance(db, 'a', 'player', 'u1', '[]');
    createInstance(db, 'b', 'player', 'u1', '[]');
    createInstance(db, 'c', 'location', 'loc1', '[]');
    expect(listInstances(db, 'player', 'u1')).toHaveLength(2);
    expect(listInstances(db, 'location', 'loc1')).toHaveLength(1);
  });
  it('moves an instance and updates history', () => {
    const db = freshDb();
    const id = createInstance(db, 'a', 'player', 'u1', '[]');
    moveInstance(db, id, 'location', 'loc1');
    setInstanceHistory(db, id, '[{"event":"dropped","at":1}]');
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'location', holder_id: 'loc1', history: '[{"event":"dropped","at":1}]' });
  });
  it('deletes an instance', () => {
    const db = freshDb();
    const id = createInstance(db, 'a', 'player', 'u1', '[]');
    deleteInstance(db, id);
    expect(getInstance(db, id)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/db/repositories/itemInstances.test.ts`
Expected: FAIL — cannot find module `./itemInstances.js`.

- [ ] **Step 3: Implement `src/db/repositories/itemInstances.ts`**

```ts
import type { Db, InstanceRow } from '../../types.js';

export function createInstance(db: Db, itemId: string, holderType: string, holderId: string, history: string): number {
  const info = db
    .prepare('INSERT INTO item_instances (item_id, holder_type, holder_id, history) VALUES (?, ?, ?, ?)')
    .run(itemId, holderType, holderId, history);
  return Number(info.lastInsertRowid);
}

export function getInstance(db: Db, instanceId: number): InstanceRow | undefined {
  return db.prepare('SELECT * FROM item_instances WHERE instance_id = ?').get(instanceId) as InstanceRow | undefined;
}

export function listInstances(db: Db, holderType: string, holderId: string): InstanceRow[] {
  return db
    .prepare('SELECT * FROM item_instances WHERE holder_type = ? AND holder_id = ?')
    .all(holderType, holderId) as InstanceRow[];
}

export function moveInstance(db: Db, instanceId: number, holderType: string, holderId: string): void {
  db.prepare('UPDATE item_instances SET holder_type = ?, holder_id = ? WHERE instance_id = ?').run(holderType, holderId, instanceId);
}

export function setInstanceHistory(db: Db, instanceId: number, history: string): void {
  db.prepare('UPDATE item_instances SET history = ? WHERE instance_id = ?').run(history, instanceId);
}

export function deleteInstance(db: Db, instanceId: number): void {
  db.prepare('DELETE FROM item_instances WHERE instance_id = ?').run(instanceId);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/db/repositories/itemInstances.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/itemInstances.ts src/db/repositories/itemInstances.test.ts
git commit -m "feat: add item instances repository"
```

---

### Task 4: Inventory operations — give/take + contents

**Files:**
- Create: `src/world/inventory.ts` (give/take/contents/history this task; drop/pickup in Task 5)
- Test: `src/world/inventoryGiveTake.test.ts`

**Interfaces:**
- Consumes: `getItemDef`; `getStack`/`setStackQuantity`/`listStacks`; `createInstance`/`listInstances`/`deleteInstance`; `Holder`/`ItemDefRow`/`StackRow`/`InstanceRow`.
- Produces: `appendHistory(history: string, event: { event: string; at: number }): string`; `giveItem(db, holder: Holder, itemId, qty, now): { ok: boolean; reason?: string }`; `takeItem(db, holder: Holder, itemId, qty): { ok: boolean; reason?: string }`; `holderContents(db, holder: Holder): { stacks: { itemId: string; quantity: number; name: string; rarity: string }[]; instances: { instanceId: number; itemId: string; name: string; rarity: string }[] }`.

- [ ] **Step 1: Write the failing test** in `src/world/inventoryGiveTake.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { listInstances, getInstance } from '../db/repositories/itemInstances.js';
import type { Holder } from '../types.js';
import { appendHistory, giveItem, holderContents, takeItem } from './inventory.js';

const player: Holder = { type: 'player', id: 'u1' };

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 10 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'legendary', value: 100, kind: 'gear', is_unique: 1, max_stack: 0 });
  return db;
}

describe('appendHistory', () => {
  it('appends an event to a JSON history array', () => {
    expect(appendHistory('[]', { event: 'created', at: 5 })).toBe('[{"event":"created","at":5}]');
  });
});

describe('giveItem / takeItem (fungible)', () => {
  it('stacks fungible items and rejects exceeding max_stack', () => {
    const db = world();
    expect(giveItem(db, player, 'ore', 6, 1).ok).toBe(true);
    expect(giveItem(db, player, 'ore', 4, 1).ok).toBe(true);    // total 10 == max_stack
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(10);
    expect(giveItem(db, player, 'ore', 1, 1).ok).toBe(false);    // would exceed max_stack 10
  });
  it('rejects an unknown item id', () => {
    const db = world();
    expect(giveItem(db, player, 'nope', 1, 1).ok).toBe(false);
  });
  it('takes fungible quantity, deleting at zero and rejecting when insufficient', () => {
    const db = world();
    giveItem(db, player, 'ore', 5, 1);
    expect(takeItem(db, player, 'ore', 3).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(2);
    expect(takeItem(db, player, 'ore', 5).ok).toBe(false);       // only 2 left
    expect(takeItem(db, player, 'ore', 2).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
  });
});

describe('giveItem / takeItem (unique)', () => {
  it('creates N instances with a created history event', () => {
    const db = world();
    expect(giveItem(db, player, 'sword', 2, 7).ok).toBe(true);
    const instances = listInstances(db, 'player', 'u1');
    expect(instances).toHaveLength(2);
    expect(JSON.parse(instances[0].history)).toEqual([{ event: 'created', at: 7 }]);
  });
  it('takes (deletes) unique instances of an item', () => {
    const db = world();
    giveItem(db, player, 'sword', 2, 1);
    expect(takeItem(db, player, 'sword', 1).ok).toBe(true);
    expect(listInstances(db, 'player', 'u1')).toHaveLength(1);
  });
});

describe('holderContents', () => {
  it('returns stacks and instances joined with defs', () => {
    const db = world();
    giveItem(db, player, 'ore', 3, 1);
    giveItem(db, player, 'sword', 1, 1);
    const c = holderContents(db, player);
    expect(c.stacks).toEqual([{ itemId: 'ore', quantity: 3, name: 'Ore', rarity: 'common' }]);
    expect(c.instances).toHaveLength(1);
    expect(c.instances[0]).toMatchObject({ itemId: 'sword', name: 'Sword', rarity: 'legendary' });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/inventoryGiveTake.test.ts`
Expected: FAIL — cannot find module `./inventory.js`.

- [ ] **Step 3: Implement `src/world/inventory.ts`** (give/take/contents/history)

```ts
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getStack, listStacks, setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance, deleteInstance, listInstances } from '../db/repositories/itemInstances.js';
import type { Db, Holder } from '../types.js';

export function appendHistory(history: string, event: { event: string; at: number }): string {
  const events = JSON.parse(history) as unknown[];
  events.push(event);
  return JSON.stringify(events);
}

export function giveItem(db: Db, holder: Holder, itemId: string, qty: number, now: number): { ok: boolean; reason?: string } {
  const def = getItemDef(db, itemId);
  if (!def) return { ok: false, reason: `No such item "${itemId}".` };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (def.is_unique === 1) {
    for (let i = 0; i < qty; i++) {
      createInstance(db, itemId, holder.type, holder.id, appendHistory('[]', { event: 'created', at: now }));
    }
    return { ok: true };
  }
  const current = getStack(db, holder.type, holder.id, itemId)?.quantity ?? 0;
  const next = current + qty;
  if (def.max_stack > 0 && next > def.max_stack) {
    return { ok: false, reason: `That would exceed the max stack of ${def.max_stack}.` };
  }
  setStackQuantity(db, holder.type, holder.id, itemId, next);
  return { ok: true };
}

export function takeItem(db: Db, holder: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const def = getItemDef(db, itemId);
  if (!def) return { ok: false, reason: `No such item "${itemId}".` };
  if (qty <= 0) return { ok: false, reason: 'Quantity must be positive.' };
  if (def.is_unique === 1) {
    const owned = listInstances(db, holder.type, holder.id).filter((i) => i.item_id === itemId);
    if (owned.length < qty) return { ok: false, reason: 'Not enough of that item.' };
    for (let i = 0; i < qty; i++) deleteInstance(db, owned[i].instance_id);
    return { ok: true };
  }
  const current = getStack(db, holder.type, holder.id, itemId)?.quantity ?? 0;
  if (current < qty) return { ok: false, reason: 'Not enough of that item.' };
  setStackQuantity(db, holder.type, holder.id, itemId, current - qty);
  return { ok: true };
}

export function holderContents(
  db: Db,
  holder: Holder,
): {
  stacks: { itemId: string; quantity: number; name: string; rarity: string }[];
  instances: { instanceId: number; itemId: string; name: string; rarity: string }[];
} {
  const stacks = listStacks(db, holder.type, holder.id).map((s) => {
    const def = getItemDef(db, s.item_id);
    return { itemId: s.item_id, quantity: s.quantity, name: def?.name ?? s.item_id, rarity: def?.rarity ?? 'common' };
  });
  const instances = listInstances(db, holder.type, holder.id).map((i) => {
    const def = getItemDef(db, i.item_id);
    return { instanceId: i.instance_id, itemId: i.item_id, name: def?.name ?? i.item_id, rarity: def?.rarity ?? 'common' };
  });
  return { stacks, instances };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/inventoryGiveTake.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/world/inventory.ts src/world/inventoryGiveTake.test.ts
git commit -m "feat: add inventory give/take and holder contents"
```

---

### Task 5: Drop / pick-up (transactional holder moves)

**Files:**
- Modify: `src/world/inventory.ts` (add drop/pickup)
- Test: `src/world/inventoryDrop.test.ts`

**Interfaces:**
- Consumes: `getPlayer` (players); `getStack`/`setStackQuantity`; `getInstance`/`moveInstance`/`setInstanceHistory`; `appendHistory`.
- Produces: `dropStack(db, userId, itemId, qty): { ok; reason? }`, `pickUpStack(db, userId, itemId, qty): { ok; reason? }` (fungible, no history → no `now`), `dropInstance(db, userId, instanceId, now): { ok; reason? }`, `pickUpInstance(db, userId, instanceId, now): { ok; reason? }`. Each moves items between the player and their current location; instance moves append a `dropped`/`picked_up` history event; both writes run inside `db.transaction`.

- [ ] **Step 1: Write the failing test** in `src/world/inventoryDrop.test.ts`

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createPlayer } from '../db/repositories/players.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { giveItem } from './inventory.js';
import { dropInstance, dropStack, pickUpInstance, pickUpStack } from './inventory.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 1 });
  return db;
}

describe('dropStack / pickUpStack', () => {
  it('moves one fungible unit player -> location and back', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 1);
    expect(dropStack(db, 'u1', 'ore', 2).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'location', 'loc1', 'ore')?.quantity).toBe(1);
    expect(pickUpStack(db, 'u1', 'ore', 3).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3);
    expect(getStack(db, 'location', 'loc1', 'ore')).toBeUndefined();
  });
  it('rejects dropping what you do not have', () => {
    const db = world();
    expect(dropStack(db, 'u1', 'ore', 1).ok).toBe(false);
  });
});

describe('dropInstance / pickUpInstance', () => {
  it('moves a unique instance player -> location with history, and back', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'u1', '[]');
    expect(dropInstance(db, 'u1', id, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'location', holder_id: 'loc1' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'dropped', at: 5 }]);
    expect(pickUpInstance(db, 'u1', id, 6).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'u1' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'dropped', at: 5 }, { event: 'picked_up', at: 6 }]);
  });
  it('rejects picking up an instance not at your location', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'location', 'elsewhere', '[]');
    expect(pickUpInstance(db, 'u1', id, 1).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- src/world/inventoryDrop.test.ts`
Expected: FAIL — `dropStack` etc. not exported.

- [ ] **Step 3: Append drop/pickup to `src/world/inventory.ts`**

Add imports at the top (merge with the existing import block — no duplicates):
```ts
import { getPlayer } from '../db/repositories/players.js';
import { getInstance, moveInstance, setInstanceHistory } from '../db/repositories/itemInstances.js';
```
Append:
```ts
function playerLocation(db: Db, userId: string): string | null {
  const player = getPlayer(db, userId);
  return player && player.state === 'active' ? player.current_location_id : null;
}

function moveStack(db: Db, from: Holder, to: Holder, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const have = getStack(db, from.type, from.id, itemId)?.quantity ?? 0;
  if (qty <= 0 || have < qty) return { ok: false, reason: 'You do not have that many.' };
  db.transaction(() => {
    setStackQuantity(db, from.type, from.id, itemId, have - qty);
    const dest = getStack(db, to.type, to.id, itemId)?.quantity ?? 0;
    setStackQuantity(db, to.type, to.id, itemId, dest + qty);
  })();
  return { ok: true };
}

export function dropStack(db: Db, userId: string, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to drop items.' };
  return moveStack(db, { type: 'player', id: userId }, { type: 'location', id: loc }, itemId, qty);
}

export function pickUpStack(db: Db, userId: string, itemId: string, qty: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to pick up items.' };
  return moveStack(db, { type: 'location', id: loc }, { type: 'player', id: userId }, itemId, qty);
}

function moveInstanceBetween(db: Db, instanceId: number, from: Holder, to: Holder, event: string, now: number): { ok: boolean; reason?: string } {
  const inst = getInstance(db, instanceId);
  if (!inst || inst.holder_type !== from.type || inst.holder_id !== from.id) {
    return { ok: false, reason: 'That item is not here.' };
  }
  db.transaction(() => {
    moveInstance(db, instanceId, to.type, to.id);
    setInstanceHistory(db, instanceId, appendHistory(inst.history, { event, at: now }));
  })();
  return { ok: true };
}

export function dropInstance(db: Db, userId: string, instanceId: number, now: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to drop items.' };
  return moveInstanceBetween(db, instanceId, { type: 'player', id: userId }, { type: 'location', id: loc }, 'dropped', now);
}

export function pickUpInstance(db: Db, userId: string, instanceId: number, now: number): { ok: boolean; reason?: string } {
  const loc = playerLocation(db, userId);
  if (!loc) return { ok: false, reason: 'You must be at a location to pick up items.' };
  return moveInstanceBetween(db, instanceId, { type: 'location', id: loc }, { type: 'player', id: userId }, 'picked_up', now);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- src/world/inventoryDrop.test.ts src/world/inventoryGiveTake.test.ts`
Expected: PASS (drop 4 + give/take 7).

- [ ] **Step 5: Commit**

```bash
git add src/world/inventory.ts src/world/inventoryDrop.test.ts
git commit -m "feat: add drop/pick-up holder moves with instance history"
```

---

### Task 6: /inventory command

**Files:**
- Create: `src/commands/inventory.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `Command`.
- Produces: default-export `Command` for `/inventory`.

- [ ] **Step 1: Implement `src/commands/inventory.ts`**

(Thin Discord adapter over the tested `holderContents` — verified by build + manual test, like the project's other command handlers. No unit test file.)

```ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import type { Command } from '../types.js';

const inventory: Command = {
  data: new SlashCommandBuilder().setName('inventory').setDescription('Show what you are carrying.'),
  async execute(interaction) {
    const db = getDb();
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to /register a character first.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: interaction.user.id });
    if (stacks.length === 0 && instances.length === 0) {
      await interaction.reply({ content: 'Your pack is empty.', ephemeral: true });
      return;
    }
    const lines: string[] = ['🎒 **Inventory**'];
    for (const s of stacks) lines.push(`• ${s.name} ×${s.quantity} _(${s.rarity})_`);
    for (const i of instances) lines.push(`• ${i.name} _(${i.rarity}, unique)_`);
    await interaction.reply({ content: lines.join('\n'), ephemeral: true });
  },
};

export default inventory;
```

- [ ] **Step 2: Build and lint**

Run: `npm run build && npm run lint`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/commands/inventory.ts
git commit -m "feat: add /inventory command"
```

---

### Task 7: /drop and /pickup commands

**Files:**
- Create: `src/commands/drop.ts`
- Create: `src/commands/pickup.ts`

**Interfaces:**
- Consumes: `getDb`, `getPlayer`, `holderContents`, `dropStack`/`dropInstance`/`pickUpStack`/`pickUpInstance`, discord.js components.
- Produces: default-export `Command` for `/drop` and `/pickup`.

- [ ] **Step 1: Implement `src/commands/drop.ts`**

(Thin adapter; the select menu offers the player's own items. Builds option values as `stack:<itemId>` or `instance:<id>`; on selection drops one. Collector pattern matches `/move` and `/board`. No unit test.)

```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { dropInstance, dropStack, holderContents } from '../world/inventory.js';
import type { Command } from '../types.js';

const drop: Command = {
  data: new SlashCommandBuilder().setName('drop').setDescription('Drop an item at your current location.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to drop items.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'You have nothing to drop.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('drop:item').setPlaceholder('Drop what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: 'Choose an item to drop:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? dropInstance(db, userId, Number(ref), Date.now())
        : dropStack(db, userId, ref, 1);
      await interaction.editReply({ content: result.ok ? 'Dropped.' : `Cannot drop: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Drop cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default drop;
```

- [ ] **Step 2: Implement `src/commands/pickup.ts`**

```ts
import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents, pickUpInstance, pickUpStack } from '../world/inventory.js';
import type { Command } from '../types.js';

const pickup: Command = {
  data: new SlashCommandBuilder().setName('pickup').setDescription('Pick up an item at your current location.'),
  async execute(interaction) {
    const db = getDb();
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to pick up items.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'location', id: player.current_location_id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'There is nothing here to pick up.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('pickup:item').setPlaceholder('Pick up what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: 'Choose an item to pick up:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? pickUpInstance(db, userId, Number(ref), Date.now())
        : pickUpStack(db, userId, ref, 1);
      await interaction.editReply({ content: result.ok ? 'Picked up.' : `Cannot pick up: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Pick-up cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default pickup;
```

- [ ] **Step 3: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: clean; all tests still pass.

- [ ] **Step 4: Commit**

```bash
git add src/commands/drop.ts src/commands/pickup.ts
git commit -m "feat: add /drop and /pickup commands"
```

---

### Task 8: GM item commands + docs

**Files:**
- Modify: `src/commands/gm.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: `defineItem`/`removeItemDef`/`listItemDefs` (itemDefs); `giveItem`/`takeItem` (world/inventory).

- [ ] **Step 1: Add the builder + dispatch in `src/commands/gm.ts`**

Add imports (with `.js`, only those not already present):
```ts
import { defineItem, listItemDefs, removeItemDef } from '../db/repositories/itemDefs.js';
import { giveItem, takeItem } from '../world/inventory.js';
```

Add an `item` subcommand group to the `/gm` builder:
```ts
    .addSubcommandGroup((g) =>
      g.setName('item').setDescription('Item catalog & grants')
        .addSubcommand((s) => s.setName('define').setDescription('Define/update an item type')
          .addStringOption((o) => o.setName('id').setDescription('Item id').setRequired(true))
          .addStringOption((o) => o.setName('name').setDescription('Display name').setRequired(true))
          .addStringOption((o) => o.setName('rarity').setDescription('Rarity'))
          .addIntegerOption((o) => o.setName('value').setDescription('Nominal value'))
          .addStringOption((o) => o.setName('kind').setDescription('Kind/tag (material, fuel, gear, key, ...)'))
          .addBooleanOption((o) => o.setName('unique').setDescription('Unique instanced item?'))
          .addIntegerOption((o) => o.setName('max-stack').setDescription('Max stack (0 = unlimited)'))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove an item type')
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List item types'))
        .addSubcommand((s) => s.setName('give').setDescription('Give items to a player')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity (default 1)')))
        .addSubcommand((s) => s.setName('take').setDescription('Take items from a player')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity (default 1)'))))
```

Add the dispatch branch (alongside the other `else if (group === ...)` branches). `Date.now()` is the injected `now` for history:
```ts
    } else if (group === 'item') {
      if (sub === 'define') {
        defineItem(db, {
          id: interaction.options.getString('id', true),
          name: interaction.options.getString('name', true),
          description: interaction.options.getString('description') ?? '',
          rarity: interaction.options.getString('rarity') ?? 'common',
          value: interaction.options.getInteger('value') ?? 0,
          kind: interaction.options.getString('kind') ?? 'material',
          is_unique: interaction.options.getBoolean('unique') ? 1 : 0,
          max_stack: interaction.options.getInteger('max-stack') ?? 0,
        });
        message = 'Item defined.';
      } else if (sub === 'remove') {
        removeItemDef(db, interaction.options.getString('item', true));
        message = 'Item removed.';
      } else if (sub === 'list') {
        const defs = listItemDefs(db);
        message = defs.length
          ? defs.map((d) => `${d.id} — ${d.name} (${d.rarity}${d.is_unique ? ', unique' : ''})`).join('\n')
          : 'No items defined.';
      } else if (sub === 'give') {
        const result = giveItem(db, { type: 'player', id: interaction.options.getUser('player', true).id },
          interaction.options.getString('item', true), interaction.options.getInteger('qty') ?? 1, Date.now());
        message = result.ok ? 'Item given.' : `Cannot give: ${result.reason}`;
      } else {
        const result = takeItem(db, { type: 'player', id: interaction.options.getUser('player', true).id },
          interaction.options.getString('item', true), interaction.options.getInteger('qty') ?? 1);
        message = result.ok ? 'Item taken.' : `Cannot take: ${result.reason}`;
      }
    }
```

- [ ] **Step 2: Build, lint, and run the suite**

Run: `npm run build && npm run lint && npm test`
Expected: build clean, lint clean, all tests PASS.

- [ ] **Step 3: Update `README.md`** — add an "Items & Inventory (Phase 3A)" subsection:

```markdown
### Items & Inventory (Phase 3A)

Items come in two flavors: **fungible** (stackable, e.g. ore, fuel) and **unique**
(one-of-a-kind instances that carry a history). Use `/inventory` to see what you hold,
`/drop` to leave an item at your current location, and `/pickup` to take one that's
lying there.

**GM setup:** `/gm item define id:<id> name:<name> [rarity] [value] [kind]
[unique] [max-stack] [description]`, `/gm item list`, `/gm item remove item:<id>`, and
`/gm item give|take player:<user> item:<id> [qty]`. `kind:fuel` marks the fuel used by
future starship travel; `value` feeds the future market.
```

- [ ] **Step 4: Commit**

```bash
git add src/commands/gm.ts README.md
git commit -m "feat: add /gm item catalog and give/take commands"
```

---

## Deployment note

After deploying, run `npm run deploy` to register `/inventory`, `/drop`, `/pickup`, and
the `/gm item` subcommands with Discord.

## Phase 3A acceptance

- A GM can define fungible and unique item types and give/take them; `/gm item list`
  shows the catalog.
- Players see holdings with `/inventory`; fungible items stack (respecting `max_stack`),
  unique items show individually.
- `/drop` and `/pickup` move items between a player and their current location
  (transactional); unique instances accrue `dropped`/`picked_up` history.
- Items can be held by players or locations via the unified holder model.
- `kind`/`value`/history are stored as seams for 3B–3F; nothing fuel/market/trade is
  wired here. All inventory logic is unit-tested against in-memory SQLite.
```
