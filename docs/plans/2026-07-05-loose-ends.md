# 1.0 Loose Ends (AI voice · guest eviction · mod-feed) — Implementation Plan (Phase 7)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish three deferred seams from the six-phase build: (A) every system announcement is **signed with the world AI name**; (B) a **guest is evicted** from a room thread when they leave its location (the owner stays); (C) the **anonymous mod-feed** is wired to mirror four flagged event types to the private admin channel.

**Design decisions (locked in brainstorm):** evict guests / keep owner; sign EVERY announcement (not just embeds); ONE voice for now (the reserved MUD voice stays unused); mod-feed covers all four event types (theft-caught, apprehend, accusation, fines/wanted changes).

**Architecture:** A `signAsAI(db, message)` helper (`**<world AI name>** · <message>`) is wrapped into the adapter-level `announce`/`dmUser`/`openBoarding` implementations (which most flavor callers route through) plus two direct sends. Eviction stays layered: a pure, testable `guestRoomsToEvict(db, userId, locationId)` selects the thread ids, and an `evictFromRooms?` **dep** (like `refreshPresence?`) does the Discord `thread.members.remove`, called from the movement/transit leave sites next to the existing `lockOwnerRooms`. The mod-feed uses the existing `postModFeed(client, db, text)` (no-op unless configured), wired into six command handlers where `interaction.client` is already in scope — the pure `world/*` law layer is untouched.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

## Global Constraints

- ESM + NodeNext: every relative import includes the `.js` extension.
- Pure-core (`src/world`, `src/db`) must not import `discord.js`; all Discord I/O is best-effort (`.catch`), never throws up the stack.
- Sign format is exactly `` `**${getWorldAiName(db)}** · ${message}` `` (bold name, a middot ` · `, then the original message unchanged).
- Eviction removes only **guests** (`hasRoomKey(...) && room.owner_id !== userId`) — never the owner.
- `postModFeed` is already a no-op when `mod_feed_channel_id` is unset and swallows send errors; every wiring point is best-effort and must not change the command's own reply.
- After each task: `npm test`, `npm run build`, `npm run lint` — all green/clean before commit.

---

## File map

- Modify `src/world/rooms.ts` — `guestRoomsToEvict`.
- Modify `src/types.ts` — `evictFromRooms?` on `MovementDeps` + `TransitDeps`.
- Modify `src/world/movement.ts` (2 leave sites), `src/world/transit.ts` (1 leave site) — call `deps.evictFromRooms?`.
- Modify `src/discord/movementDeps.ts`, `src/discord/transitDeps.ts` — implement `evictFromRooms`; sign `announce`/`dmUser`/`openBoarding`.
- Modify `src/discord/miningDeps.ts` — sign `announce`.
- Modify `src/discord/aiIdentity.ts` — add `signAsAI`.
- Modify `src/discord/weatherDisplay.ts` (announceChange), `src/commands/steal.ts` (caught notice) — sign direct sends.
- Modify `src/commands/steal.ts`, `apprehend.ts`, `accuse.ts`, `payfine.ts`, `gm.ts` (set/clear-wanted) — wire `postModFeed`.
- Tests: `src/world/rooms.test.ts`, `src/discord/aiIdentity` sign (a small pure test), `src/world/movement.test.ts` (evict-called).

---

### Task 1: `guestRoomsToEvict` (pure eviction selection)

**Files:**
- Modify: `src/world/rooms.ts`
- Test: `src/world/rooms.test.ts` (append)

**Interfaces:**
- Consumes: `listRoomsAt`, `hasRoomKey` (rooms repo).
- Produces: `guestRoomsToEvict(db, userId, locationId): string[]` — the `thread_id`s of rooms at `locationId` where `userId` is a **guest** (holds a key AND is not the owner). Rooms the user owns, and rooms where they hold no key, are excluded.

- [ ] **Step 1: Write the failing test**

Append to `src/world/rooms.test.ts`:

```ts
import { guestRoomsToEvict } from './rooms.js';
import { createRoom, addRoomKey } from '../db/repositories/rooms.js';

describe('guestRoomsToEvict', () => {
  it('returns rooms where the user is a guest, never owned or keyless rooms', () => {
    const db = db0();
    createRoom(db, { threadId: 'owned', locationId: 'L', ownerId: 'u1', name: 'Mine' });
    createRoom(db, { threadId: 'guest', locationId: 'L', ownerId: 'u2', name: 'Theirs' });
    createRoom(db, { threadId: 'nokey', locationId: 'L', ownerId: 'u3', name: 'Locked out' });
    createRoom(db, { threadId: 'elsewhere', locationId: 'M', ownerId: 'u2', name: 'Away' });
    addRoomKey(db, 'guest', 'u1');       // u1 is a guest here
    addRoomKey(db, 'elsewhere', 'u1');   // guest, but different location
    expect(guestRoomsToEvict(db, 'u1', 'L')).toEqual(['guest']);
    expect(guestRoomsToEvict(db, 'u1', 'M')).toEqual(['elsewhere']);
    expect(guestRoomsToEvict(db, 'stranger', 'L')).toEqual([]);
  });
});
```

(`db0()` is the existing helper in `rooms.test.ts`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/rooms.test.ts`
Expected: FAIL — `guestRoomsToEvict` not exported.

- [ ] **Step 3: Implement**

Append to `src/world/rooms.ts` (imports: add `listRoomsAt` to the existing `'../db/repositories/rooms.js'` import):

```ts
/** thread_ids of rooms at `locationId` where `userId` is a guest (has a key, not the owner). */
export function guestRoomsToEvict(db: Db, userId: string, locationId: string): string[] {
  return listRoomsAt(db, locationId)
    .filter((r) => r.owner_id !== userId && hasRoomKey(db, r.thread_id, userId))
    .map((r) => r.thread_id);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/world/rooms.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/world/rooms.ts src/world/rooms.test.ts
git commit -m "feat(rooms): guestRoomsToEvict selection logic"
```

---

### Task 2: `signAsAI` + sign every announcement

**Files:**
- Modify: `src/discord/aiIdentity.ts` (add `signAsAI`)
- Modify: `src/discord/movementDeps.ts`, `src/discord/transitDeps.ts`, `src/discord/miningDeps.ts` (sign the `announce`/`dmUser`/`openBoarding` sends)
- Modify: `src/discord/weatherDisplay.ts` (announceChange), `src/commands/steal.ts` (caught notice) — sign the direct sends
- Test: `src/discord/aiIdentity.test.ts` (create — a tiny pure test of `signAsAI`)

**Interfaces:**
- Consumes: `getWorldAiName` (config).
- Produces: `signAsAI(db, message: string): string` → `` `**${getWorldAiName(db)}** · ${message}` ``.

- [ ] **Step 1: Write the failing test**

Create `src/discord/aiIdentity.test.ts`:

```ts
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setWorldAiName } from '../db/repositories/config.js';
import { signAsAI } from './aiIdentity.js';

describe('signAsAI', () => {
  it('prefixes the message with the world AI name', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(signAsAI(db, '*Vael arrives.*')).toBe('**The Mesh** · *Vael arrives.*');
    setWorldAiName(db, 'Aletheia');
    expect(signAsAI(db, 'hello')).toBe('**Aletheia** · hello');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/discord/aiIdentity.test.ts`
Expected: FAIL — `signAsAI` not exported.

- [ ] **Step 3: Implement `signAsAI` + wire the sends**

In `src/discord/aiIdentity.ts`, add (import `getWorldAiName` — it's already imported there):

```ts
/** Prefix a system message with the world AI name so it "speaks" as the AI. */
export function signAsAI(db: Db, message: string): string {
  return `**${getWorldAiName(db)}** · ${message}`;
}
```

Then wrap the sends (all these adapters already have `db` in scope):
- `src/discord/movementDeps.ts`: in `dmUser`, `await user?.send(signAsAI(db, message))`; in `announce`, `await channel.send(signAsAI(db, message))`.
- `src/discord/transitDeps.ts`: in `announce`, `channel.send(signAsAI(db, message))`; in `openBoarding`, `channel.send(signAsAI(db, message))`.
- `src/discord/miningDeps.ts`: in `announce`, `channel.send(signAsAI(db, message))`.
- `src/discord/weatherDisplay.ts`: `announceChange`'s direct `.send(...)` → wrap the string in `signAsAI(db, ...)`.
- `src/commands/steal.ts`: the caught-notice `channel.send(...)` → wrap in `signAsAI(db, ...)`.
Import `signAsAI` from `'./aiIdentity.js'` (or `'../discord/aiIdentity.js'` from `steal.ts`) in each file.

- [ ] **Step 4: Run test + suite**

Run: `npx vitest run src/discord/aiIdentity.test.ts` → PASS.
Run: `npm test` → all green (existing tests don't assert exact announce text; if any snapshot/exact-string test on an announce exists, update it to include the `**Name** · ` prefix — do NOT weaken). `npm run build && npm run lint` → clean.

- [ ] **Step 5: Commit**

```bash
git add src/discord/aiIdentity.ts src/discord/aiIdentity.test.ts src/discord/movementDeps.ts src/discord/transitDeps.ts src/discord/miningDeps.ts src/discord/weatherDisplay.ts src/commands/steal.ts
git commit -m "feat(ai): sign every system announcement with the AI name"
```

---

### Task 3: `evictFromRooms` dep + wire into leave paths

**Files:**
- Modify: `src/types.ts` (`evictFromRooms?` on `MovementDeps` + `TransitDeps`)
- Modify: `src/discord/movementDeps.ts`, `src/discord/transitDeps.ts` (implement `evictFromRooms`)
- Modify: `src/world/movement.ts` (2 leave sites), `src/world/transit.ts` (1 leave site)
- Test: `src/world/movement.test.ts` (append — evict is called on leave)

**Interfaces:**
- Consumes: `guestRoomsToEvict` (rooms domain, in the dep impl).
- Produces: optional dep `evictFromRooms?(userId: string, locationId: string): Promise<void>` on `MovementDeps` and `TransitDeps`; called at each leave site as `await deps.evictFromRooms?.(userId, fromId)`.

- [ ] **Step 1: Write the failing test**

Append to `src/world/movement.test.ts` a test that leaving calls `evictFromRooms` with `(userId, fromId)`. Use a `MovementDeps` stub that records `evictFromRooms` calls; set up two linked locations + a player at L1; `beginTransit(deps, 'u1', 'L2')`; assert the stub recorded a call `('u1', 'L1')`. Model the deps stub on the existing tests in this file (they already build a `MovementDeps` stub); add `evictFromRooms: async (u, l) => { evicted.push([u, l]); }` and assert `evicted` contains `['u1', 'L1']`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/world/movement.test.ts`
Expected: FAIL — nothing calls `evictFromRooms`.

- [ ] **Step 3: Add the dep type + calls + impl**

In `src/types.ts`, add to `MovementDeps` (after `refreshPresence?`) and to `TransitDeps`:

```ts
  /** Optional: remove the user from any room threads they're a guest of at this location. */
  evictFromRooms?(userId: string, locationId: string): Promise<void>;
```

In `src/world/movement.ts`, at BOTH leave sites (right after the existing `lockOwnerRooms(db, userId, fromId);` in `startTransit` and `arriveInstantly`), add:

```ts
    await deps.evictFromRooms?.(userId, fromId);
```

In `src/world/transit.ts`, in `departFlight`'s per-passenger loop (right after `lockOwnerRooms(db, u, route.hub_location_id);`), add:

```ts
      await deps.evictFromRooms?.(u, route.hub_location_id);
```

In `src/discord/movementDeps.ts` and `src/discord/transitDeps.ts`, add the impl to the returned deps object (both have `client` + `db`; import `guestRoomsToEvict` from `'../world/rooms.js'`):

```ts
    async evictFromRooms(userId, locationId) {
      for (const threadId of guestRoomsToEvict(db, userId, locationId)) {
        const thread = await client.channels.fetch(threadId).catch(() => null);
        if (thread?.isThread()) await thread.members.remove(userId).catch(() => {});
      }
    },
```

- [ ] **Step 4: Run test + suite**

Run: `npx vitest run src/world/movement.test.ts` → PASS.
Run: `npm test` → all green (existing movement/transit tests use stubs without `evictFromRooms`, and it's optional (`?.`), so they're unaffected). `npm run build && npm run lint` → clean.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/world/movement.ts src/world/transit.ts src/discord/movementDeps.ts src/discord/transitDeps.ts src/world/movement.test.ts
git commit -m "feat(rooms): evict guests from room threads when they leave a location"
```

---

### Task 4: Wire the anonymous mod-feed to four event types

**Files:**
- Modify: `src/commands/steal.ts`, `src/commands/apprehend.ts`, `src/commands/accuse.ts`, `src/commands/payfine.ts`, `src/commands/gm.ts` (set-wanted + clear-wanted)

**Interfaces:**
- Consumes: `postModFeed(client, db, text)` (aiIdentity); `getPlayer` (for character names/locations).
- Produces: each flagged event mirrors a one-line notice to the mod-feed (a no-op unless `mod_feed_channel_id` is configured).

Adapter task — verify via build/lint + suite green. Each `postModFeed` call is best-effort and MUST NOT alter the command's own reply (add it alongside the existing reply, `await postModFeed(interaction.client, db, text)` — it already swallows errors).

- [ ] **Step 1: Wire each site.** Import `postModFeed` from `'../discord/aiIdentity.js'` in each file. Use character names where available (`getPlayer(db, id)?.character_name ?? '<@' + id + '>'`) and a location name where in scope (`getLocation(db, locId)?.name`). At each event's SUCCESS path (after the existing guards, so a rejected action posts nothing):
  - **steal.ts** (caught branch, ~line 34): `await postModFeed(interaction.client, db, `⚠️ Theft: ${thiefName} caught robbing ${victimName}${loc}.`);`
  - **apprehend.ts** (success, ~line 28): `await postModFeed(interaction.client, db, `⚠️ Apprehend: ${apprehenderName} took down ${targetName}${loc}.`);`
  - **accuse.ts** (report filed, ~line 22): `await postModFeed(interaction.client, db, `⚠️ Report: ${accuserName} accuses ${targetName}.`);`
  - **payfine.ts** (`res.ok`, ~line 13): `await postModFeed(interaction.client, db, `⚠️ Fine paid: ${userName} (restitution ${res.paidVictim ?? 0}, sink ${res.paidSink ?? 0}).`);`
  - **gm.ts** set-wanted (~line 760): `await postModFeed(interaction.client, db, `⚠️ Wanted set: ${targetName} — ${crime}.`);`
  - **gm.ts** clear-wanted (~line 772): `await postModFeed(interaction.client, db, `⚠️ Wanted cleared: ${targetName}.`);`
  (Read each handler for the exact in-scope variable names — thief/victim/target/user ids and any location id — and derive the display names/locations from them. Keep the strings sensible; exact wording is flexible.)

- [ ] **Step 2: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: with `/gm config mod-feed-channel` set, a caught theft / apprehend / accuse / payfine / gm wanted-set / gm wanted-clear each drop a line into that channel; with no channel set, everything works silently as before.

- [ ] **Step 3: Commit**

```bash
git add src/commands/steal.ts src/commands/apprehend.ts src/commands/accuse.ts src/commands/payfine.ts src/commands/gm.ts
git commit -m "feat(mod-feed): mirror theft/apprehend/accuse/fine/wanted events to admins"
```

---

## Self-review (completed)

- **Coverage:** (A) `signAsAI` wraps the 3 dep `announce`/`dmUser`/`openBoarding` impls (covering movement/transit/mining/encounter/gm-teleport/apprehend announces, which all route through the deps) plus the 2 direct sends (weather-change, steal-caught) — every system flavor line is now signed (Task 2). (B) guest eviction: pure `guestRoomsToEvict` (Task 1) + the `evictFromRooms` dep called at all three leave sites, owner excluded (Task 3). (C) mod-feed wired to all four event categories across six handlers (Task 4). The reserved MUD voice stays unbuilt per the brainstorm.
- **Layering:** signing + eviction Discord I/O live in adapters/deps; the pure eviction selection is testable; `world/*` law code is untouched by the mod-feed (wired in command handlers). No `discord.js` enters pure-core.
- **Best-effort:** every new Discord call (`members.remove`, `postModFeed`, signed sends) is `.catch`-guarded or already no-op-safe; none alters a command's own reply or throws.
- **Optional dep** `evictFromRooms?` uses the `refreshPresence?` pattern, so existing tests/stubs (which omit it) are unaffected.

## Verification (end of phase)

- `npm test` green; `npm run build` + `npm run lint` clean.
- Manual: announcements read `**<AI name>** · …`; a guest who leaves a room's location is dropped from the thread while the owner keeps theirs; with a mod-feed channel configured, the four event types post there (and nothing posts when unconfigured).
