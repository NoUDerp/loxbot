# loxbot — Phase 3B: Resource Gathering & Mining

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (locations, biomes, players, movement, the pure-core/injected-adapter
+ repository + restart-safe-reconcile patterns), Phase 2A (weather `loot_modifier` seam),
Phase 2C (the timed-activity reconcile/tick pattern), Phase 3A (`item_defs` + `giveItem`).

## Overview

Locations yield resources based on their **biome**. A biome defines one or more
**resources**, each tagged `mine` or `gather`; every *location* of that biome has its own
independent, regenerating **node** (a per-resource pool). Players run `/mine` or `/gather`
to start a **fixed-duration timed harvest session** at their current location — it
auto-completes and deposits the haul into their inventory with a notification, so casual
players never have to sit and repeat an action.

While one or more players harvest the same node, the node gives up resource at a fixed
**extraction rate**, **split among the active miners at each instant** — so each player's
take is proportional to how long they mined during the overlap. The node only
**regenerates while idle**. This makes nodes a shared, contested, living-world resource
rather than a private timer. Materials gathered here feed crafting (3D), the market (3E),
and starship fuel (3F).

## Goals

- Per-biome resource templates (which items, pool cap, regen rate, extraction rate,
  session duration), GM-authored.
- Per-location independent depletion state that regenerates lazily over time.
- `/mine` and `/gather`: fixed-duration sessions that auto-deposit, one active per player.
- Shared, **time-proportional** yield when multiple players mine the same node.
- Weather's `loot_modifier` scales the haul (consumes the 2A seam).
- Restart-safe (sessions are DB state; completions reconciled and rescheduled on startup).
- GM tooling to author resource templates and override node pools.

## Non-goals (this slice)

Crafting (3D), market/selling (3E), starship fuel wiring (3F). Combat/danger while
harvesting and monster encounters (Phase 4). Per-location resource overrides beyond the
biome template (hybrid model — a possible later refinement). Tools/equipment that modify
yield. Randomised yield rolls (extraction is deterministic rate×time). Per-resource skill
levels / XP.

## Architecture

Repositories + a pure engine + an injected adapter + thin commands, matching every prior
slice.

- **`src/db/repositories/biomeResources.ts`** — the per-biome templates (upsert/get/list/remove).
- **`src/db/repositories/resourceNodes.ts`** — per-location pool state (get/upsert/list).
- **`src/db/repositories/miningSessions.ts`** — active sessions (get/insert/update accrued/
  delete/list, list-by-node).
- **`src/world/mining.ts`** — PURE engine (no discord.js): `settleNode`, `startSession`,
  `completeSession`, `cancelSession`, `reconcileMining`, plus read helpers. Time injected
  as `now: number`. **No randomness.**
- **`src/discord/miningDeps.ts`** — injected `MiningDeps` adapter (schedule a completion,
  announce a result), mirroring `transitDeps`.
- **`src/commands/mine.ts`**, **`src/commands/gather.ts`** — thin adapters over `startSession`.
- **`src/commands/gm.ts`** (modify) — `/gm resource set|remove|list`, `/gm node set`.
- **`src/commands/move.ts`** + transit boarding (modify) — call `cancelSession` before departing.

Pure `world/mining.ts` is unit-tested against in-memory SQLite with injected `now`; it
contains no discord.js and no `Date.now()`/`Math.random()`.

## Data model (SQLite)

```
biome_resources(                      -- per-biome template (GM-authored)
  biome TEXT NOT NULL,
  item_id TEXT NOT NULL,              -- references item_defs.id
  method TEXT NOT NULL,               -- 'mine' | 'gather'
  max_amount REAL NOT NULL,           -- pool capacity
  regen_rate REAL NOT NULL,           -- units per minute, accrued only while idle
  extraction_rate REAL NOT NULL,      -- units per minute given up while mined (split among miners)
  session_seconds INTEGER NOT NULL,   -- fixed harvest-session duration
  PRIMARY KEY (biome, item_id)
)

resource_nodes(                       -- per-location depletion state (created lazily)
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  amount REAL NOT NULL,               -- current pool, 0..max_amount
  last_update_at INTEGER NOT NULL,    -- ms; the canonical settle marker for this node
  PRIMARY KEY (location_id, item_id)
)

mining_sessions(                      -- active timed harvests
  player_id TEXT PRIMARY KEY,         -- one active session per player
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  method TEXT NOT NULL,
  started_at INTEGER NOT NULL,        -- ms
  ends_at INTEGER NOT NULL,           -- ms (started_at + session_seconds*1000)
  accrued REAL NOT NULL               -- resource accrued so far (pre-loot_modifier, pre-floor)
)
```

Additive `CREATE TABLE IF NOT EXISTS` in `applySchema` (the established pattern). All times
are **milliseconds** (consistent with transit). `resource_nodes` rows are created on first
access for a (location, item), initialised to `max_amount` at the current time.

## The extraction engine (`world/mining.ts`, pure)

The core is **settle-on-event**. Between any two events (a session starting or ending) the
set of active miners on a node is constant, so a single settle of that interval is exact.

`settleNode(db, locationId, itemId, now)`:
1. Load (or lazily create at `max_amount`) the node; load matching biome resource for
   rates. Let `Δt = (now − last_update_at)` in minutes; if `Δt <= 0`, return.
2. Let `N` = count of active `mining_sessions` on this (location, item).
3. **Idle (`N === 0`):** `amount = min(max_amount, amount + regen_rate·Δt)`.
4. **Mined (`N ≥ 1`):** `extracted = min(amount, extraction_rate·Δt)`;
   `amount −= extracted`; add `extracted / N` to each active session's `accrued`.
5. Set `last_update_at = now`; persist node + sessions.

Every operation **settles the node before changing the active set**, which keeps the
interval-constant invariant true:

- `startSession(db, userId, method, itemId, now)` → validate (below) → `settleNode` →
  insert the session (so the new miner accrues from `now` onward) → return `{ ok, endsAt }`.
- `completeSession(db, userId, now)` / `cancelSession(db, userId, now)` → `settleNode` →
  read the finishing player's `accrued`, deposit `floor(accrued × lootModifier)` via
  `giveItem` (where `lootModifier = conditionFor(location)?.loot_modifier ?? 1.0`), delete
  the session. (Completion = the session's timer fired / `now ≥ ends_at`; cancellation =
  the player moved or left.)
- `reconcileMining(db, deps, now)` (on `ready`): for every node with active sessions,
  `settleNode`; for every session with `ends_at ≤ now`, `completeSession`; for the rest,
  `deps.scheduleCompletion(playerId, ends_at)`.

**Validation in `startSession`** (returns `{ ok: false, reason }`): player not registered/
active; player has no `current_location_id` (in transit); player already has a session;
the location's biome has no resource matching `method` (and `itemId` when one was chosen).

**Pool-empties note:** if a node empties partway through an inter-event interval, the
remaining time of that interval yields nothing on the *next* settle (amount 0 → extracted
0). Accrual is therefore exact to settle granularity; the only imprecision is within a
single interval that straddles the empty point, which is acceptable and self-corrects.

**Deterministic:** extraction and regen are rate×time; there is no rng anywhere in mining.

## Commands

- **`/mine`**, **`/gather`** — thin adapters over `startSession` with the matching `method`:
  - Reject (ephemeral) when not active, not at a location (in transit), or already harvesting.
  - Find the location's biome resources matching the method. None → "Nothing to mine/gather
    here." Exactly one → start it. More than one → a select menu to choose the item (the
    `/drop` collector pattern), then start.
  - On start: schedule completion via `MiningDeps`; reply with the item being worked + ETA.
  - Running the command while already harvesting → a status reply (item, time remaining,
    approximate accrued so far computed via a read-only settle).
- Completion posts a notification (the transit-arrival pattern) reporting the deposited
  amount; weather-reduced hauls are reflected in the number.

## Movement integration

`/move` (begin transit / local move) and transit `/board` call `cancelSession(db, userId,
now)` before moving the player — settling and depositing the partial haul so leaving never
loses accrued resource. `guildMemberRemove` cleanup also deletes any active session. (No
new movement rules; this is a pre-step on the existing paths.)

## GM tooling (all `isGm`-gated)

- `/gm resource set biome:<b> item:<id> method:<mine|gather> max:<n> regen:<n>
  extraction:<n> duration:<seconds>` — upsert a biome-resource template; validates `item:<id>`
  exists in `item_defs`.
- `/gm resource remove biome:<b> item:<id>`.
- `/gm resource list [biome]` — list templates (optionally filtered).
- `/gm node set location:<chan> item:<id> amount:<n>` — override a location's current pool
  (event setup / testing); creates the node row if absent.

## Restart safety & reliability

- Sessions and node pools are persisted DB state; no in-memory authority. On `ready`,
  `reconcileMining` settles, completes overdue sessions, and reschedules the rest — the
  Phase 2C transit pattern. A crash mid-session resumes correctly (settle is purely a
  function of `last_update_at` and `now`).
- Writes that span two rows (settle + deposit on completion; settle + insert on start) run
  inside `db.transaction` so a partial update can't duplicate or lose resource.
- `setStackQuantity`/`giveItem` already guard non-positive quantities; a `floor`ed haul of
  0 (e.g. tiny accrual × harsh weather) deposits nothing rather than erroring.
- Idempotent: `completeSession`/`cancelSession` no-op when the player has no session.

## Seams (designed-for, not wired here)

- `method` already distinguishes `mine`/`gather` — no new work for either verb.
- Consumes 3A `giveItem` (deposit) and 2A `loot_modifier` (yield scaling).
- Gathered materials are consumed by **3D crafting** and priced by the **3E market**;
  `kind='fuel'` items mined here feed the **3F charter** — none wired in this slice.
- A future Phase 4 "harvesting draws danger" hook can read weather `combat_modifier` at the
  node; not stored on `biome_resources` here (YAGNI).

## Testing

- Unit (in-memory SQLite, injected `now`; no rng needed):
  - `settleNode`: idle regen accrues and **caps at `max_amount`**; single-miner extraction
    over an interval; **two miners split 50/50** over a shared window; **staggered miners**
    (A alone → A+B → A alone) give A the larger, time-proportional share and B the smaller;
    pool-empties mid-session yields no negative amount and stops further accrual.
  - `startSession`: each validation path (no resource for method, already harvesting, in
    transit / no location, inactive); single-resource start vs the multi-resource selection
    input; node lazily created at `max_amount`.
  - `completeSession`/`cancelSession`: deposit applies `loot_modifier` and `floor`, calls
    `giveItem`, removes the session; cancel deposits the partial accrual; zero-floor deposits
    nothing; idempotent no-op when no session.
  - `reconcileMining`: completes sessions past `ends_at`, reschedules the rest via a stub
    `MiningDeps`, settles nodes once.
- `/mine`, `/gather`, the `/gm resource|node` subcommands, and the movement-cancel hook are
  thin adapters, verified manually.

## Decisions (settled)

- **Pacing:** shared **depleting nodes** (not a per-player private cooldown), so resources
  are contested and living-world.
- **Resource definitions:** **per-biome templates** (scalable, reuses the biome system);
  depletion state is per-location.
- **Action:** **separate `/mine` and `/gather`**, each acting on resources tagged with its
  method, sharing one pure `startSession` core.
- **Session model:** a **fixed-duration timed session** that **auto-collects** (casual-
  friendly); moving away ends it early and deposits the partial haul.
- **Concurrency:** yield is **split among concurrent miners proportional to mining time**,
  computed exactly by settling at each start/stop event.
- **Determinism:** no rng; extraction and regen are rate×time. Weather `loot_modifier`
  scales the deposited haul.
