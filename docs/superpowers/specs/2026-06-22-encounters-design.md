# loxbot — Phase 4A-2: Encounters

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3B (per-biome definitions + per-location lazily-restocking nodes — the
`settleNode` pattern), Phase 3A (`giveItem` for loot), Phase 2A (weather `combat_modifier`),
Phase 4A-1 (`killPlayer` + corpses), Phase 1 (players, locations, biome, the
pure-core/injected-adapter + repository patterns).

## Overview

The repeatable PvE content engine. A GM defines **per-biome encounters** — monsters to slay
and ruins to pillage — each with a success chance, a death chance, a spawn pool, and a loot
table. Every location of a matching biome has a **depleting spawn pool** that lazily
regenerates (the 3B mining pattern). `/hunt` (monsters) and `/pillage` (ruins) resolve a
**lightweight risk roll**: a win consumes a spawn and rolls the loot table (`giveItem`); a
loss may **kill** you (`killPlayer` from 4A-1 — corpse + respawn) or leave you wounded. This
distributes valuable items into the economy and generates the "journey + prize" loop. No
HP/turn-based combat and no new character stats this slice; depletion + death risk pace it.

## Goals

- GM-authored per-biome encounters (monster/ruin) with success/death chances, spawn pool,
  and a per-item-chance loot table.
- Per-location depleting spawn pools that lazily regenerate toward a max (the 3B node pattern).
- `/hunt` and `/pillage`: roll success (scaled by weather `combat_modifier`); win → consume a
  spawn + roll loot; loss → death-chance roll → `killPlayer`, else escape wounded.
- Reuse 2A `combat_modifier`, 3A `giveItem`, 4A-1 `killPlayer`/corpses; deterministic core
  (`now`/`rng` injected).

## Non-goals (this slice)

HP / turn-based combat / character stats. Gear- or ship-based combat bonuses (a seam — items
have no combat stats). Per-player encounter cooldowns (depletion + death are the pacing).
Scaling/level difficulty. Loot scaled by weather `loot_modifier` (a seam; `combat_modifier`
is the weather lever used here). Multi-player party encounters (solo). Boss/unique
one-time encounters beyond the spawn-pool model.

## Architecture

Repositories + a pure module + thin command adapters, matching every prior slice (closely
mirroring 3B mining).

- **`src/db/repositories/biomeEncounters.ts`** (new) — encounter definitions (set/get/list/
  list-by-biome/remove).
- **`src/db/repositories/encounterLoot.ts`** (new) — loot-table lines per encounter.
- **`src/db/repositories/encounterSpawns.ts`** (new) — per-location spawn pool state.
- **`src/world/encounters.ts`** (new, pure) — `settleSpawn`, `availableEncounters`,
  `resolveEncounter`. Reuses `conditionFor` (combat_modifier), `giveItem`, `killPlayer`; no
  discord.js; `now`/`rng` injected.
- **`src/commands/hunt.ts`**, **`src/commands/pillage.ts`** (new) — thin adapters over a
  shared `runEncounter(interaction, method)` flow in **`src/discord/encounterFlow.ts`** (lives
  in `discord/`, not `commands/`, since `commands/` files must default-export a `Command`).
- **`src/commands/gm.ts`** (modify) — `/gm encounter set|loot|remove|list`, `/gm spawn set`.

Pure `world/encounters.ts` is unit-tested against in-memory SQLite with injected `now`/`rng`;
no discord.js, no `Date.now()`/`Math.random()`. `resolveEncounter` is pure DB and returns the
death location ids so the command layer does the Discord channel-view swap (mirroring
`killPlayer`).

## Data model (SQLite)

```
biome_encounters(
  id TEXT PRIMARY KEY,            -- global id, e.g. 'rust_wolf', 'collapsed_vault'
  biome TEXT NOT NULL,            -- the biome this encounter appears in
  name TEXT NOT NULL,
  kind TEXT NOT NULL,            -- 'monster' | 'ruin'
  success_chance REAL NOT NULL,  -- base win probability 0..1 (pre-weather)
  death_chance REAL NOT NULL,    -- chance a LOSS kills you, 0..1
  max_spawns REAL NOT NULL,      -- spawn pool ceiling
  regen_rate REAL NOT NULL       -- spawns per minute regenerated while below max
)

encounter_loot(
  encounter_id TEXT NOT NULL,    -- references biome_encounters.id
  item_id TEXT NOT NULL,
  drop_chance REAL NOT NULL,     -- 0..1 independent per-entry roll
  qty INTEGER NOT NULL,
  PRIMARY KEY (encounter_id, item_id)
)

encounter_spawns(                -- per-location depleting pool (created lazily)
  location_id TEXT NOT NULL,
  encounter_id TEXT NOT NULL,
  count REAL NOT NULL,           -- current spawns, 0..max_spawns (REAL for fractional regen)
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, encounter_id)
)
```

Additive `CREATE TABLE IF NOT EXISTS` for all three. Times are **milliseconds**; `regen_rate`
is **per minute** (`dtMin = (now − last_update_at) / 60000`). A globally-unique encounter `id`
plus a `biome` field (like recipes) lets `encounter_loot`/`encounter_spawns` key on
`encounter_id` alone.

## Spawn pools (`world/encounters.ts`, pure)

- **`settleSpawn(db, locationId, encounterId, now)`** — load (or lazily create at `max_spawns`)
  the spawn row; `dtMin = (now − last_update_at)/60000`; if `dtMin > 0` and `count <
  max_spawns`, `count = min(max_spawns, count + regen_rate·dtMin)`; always advance
  `last_update_at = now`. (The 3B idle-regen, no concurrency. A spawn is consumed only on a
  win.)
- **`availableEncounters(db, userId, method): BiomeEncounterRow[]`** — the player's location's
  biome encounters with `kind === method`, each settled, with `count ≥ 1` (you need a whole
  spawn to take on). Empty when not at a location.

## Resolution (`world/encounters.ts`, pure)

**`resolveEncounter(db, userId, method, encounterId, now, rng): EncounterOutcome`** where
`EncounterOutcome = { outcome: 'rejected'; reason } | { outcome: 'escaped' } | { outcome:
'won'; drops: { itemId: string; qty: number }[] } | { outcome: 'died'; corpseId: number;
fromLocationId: string; respawnLocationId: string }`:

1. Validate: player active and at a location; the encounter exists, its `biome` matches the
   location's biome, and `kind === method`; `settleSpawn`; the settled `count ≥ 1` — else
   `{ outcome: 'rejected', reason }`.
2. `combatMod = conditionFor(db, location)?.combat_modifier ?? 1.0`; `effSuccess = min(1,
   success_chance / combatMod)` (a harsher-weather `combat_modifier > 1` lowers the win
   chance).
3. `if (rng() < effSuccess)` → **win**: decrement the spawn `count` by 1; for each
   `encounter_loot` entry, `if (rng() < drop_chance)` deposit it (`giveItem(player, item_id,
   qty, now)`) and record it in `drops`; return `{ outcome: 'won', drops }`.
4. Else → **loss**: `if (rng() < death_chance)` → call `killPlayer(db, userId, now)`; on its
   success return `{ outcome: 'died', corpseId, fromLocationId, respawnLocationId }` (the
   command swaps views); else (or if `killPlayer` couldn't run, e.g. no respawn configured)
   → `{ outcome: 'escaped' }`. A loss does **not** consume a spawn.

The win path's spawn-decrement + loot deposits run inside a `db.transaction`; the rng call
order is fixed (success roll → on win, per-loot-entry rolls; on loss, death roll) for
deterministic tests.

## Commands

- **`/hunt`** (method `'monster'`) and **`/pillage`** (method `'ruin'`) — thin adapters over a
  shared `runEncounter(interaction, method)`:
  - Reject if not at a location / not active. `availableEncounters(method)` — none → "Nothing
    to hunt/pillage here." One → resolve it; several → a select menu, then resolve.
  - Report the outcome: **won** (list the drops, or "you find nothing of value"), **escaped**
    ("you barely escape with your life"), or **died** — on death the command swaps the dead
    player's channel views (`buildMovementDeps`: revoke `fromLocationId`, grant
    `respawnLocationId`) and posts a **public** death notice in the location channel.
  - Uses the established select/collector pattern; `resolveEncounter` re-validates server-side.
- **GM (all `isGm`-gated):**
  - `/gm encounter set id:<id> biome:<b> name:<name> kind:<monster|ruin> success:<0..1>
    death:<0..1> max:<n> regen:<n>` — create/update an encounter.
  - `/gm encounter loot encounter:<id> item:<id> chance:<0..1> qty:<n>` — add/update a loot
    line (validates the item exists in `item_defs`).
  - `/gm encounter remove id:<id>` (deletes the encounter + its loot lines), `/gm encounter
    list [biome]`.
  - `/gm spawn set location:<chan> encounter:<id> count:<n>` — override a location's spawn pool
    (event setup / testing).

## Seams (designed-for, not wired here)

- **Gear/ship combat bonus:** a future item-combat stat folds into `effSuccess`; nothing here.
- **Loot scaled by weather `loot_modifier`:** the drop rolls could later multiply by it (as 3B
  does for mining yield); only `combat_modifier` is consumed now.
- **Encounter cooldown / scaling difficulty / party encounters:** later additions on top of the
  spawn-pool + risk-roll core.
- Death/corpses (4A-1) and the loot economy (3A–3E) are consumed, not extended.

## Error handling & reliability

- All resolution logic is synchronous and pure; failures surface via the existing command
  try/catch + `errorReporter`. The win path (spawn decrement + loot deposits) runs in a
  `db.transaction`; `killPlayer` is itself atomic.
- Restock is **lazy** (computed from `last_update_at` on access) — no timers, nothing to
  reconcile on restart; spawn pools and encounter defs are DB state.
- All validation precedes mutation; component values (encounter id) are re-validated in
  `resolveEncounter` (biome/kind/spawn-count); `combat_modifier` defaults to 1.0 when a
  location has no weather.
- A loss with no respawn point configured can't run `killPlayer` (it rejects); the resolver
  treats that as `escaped` so an unconfigured world never strands a player. GM-set
  success/death/chance values are clamped at use via `min(1, …)` on `effSuccess`.

## Testing

- Unit (in-memory SQLite, injected `now`/`rng`):
  - `biomeEncounters` / `encounterLoot` / `encounterSpawns` repo round-trips.
  - `settleSpawn`: lazy-create at `max_spawns`; regen toward max and caps; no change at/above
    max or `dtMin ≤ 0`.
  - `availableEncounters`: filters by the location biome, `kind`, and settled `count ≥ 1`.
  - `resolveEncounter` (deterministic `rng` stub returning a scripted sequence):
    - **win** — `rng` below `effSuccess` → spawn `count` decremented by 1, loot entries with
      `rng < drop_chance` deposited via `giveItem` (assert the exact items), `drops` returned.
    - **escape** — `rng` above `effSuccess` then above `death_chance` → no spawn consumed, no
      death, `{ outcome:'escaped' }`.
    - **death** — `rng` above `effSuccess` then below `death_chance` → `killPlayer` ran (corpse
      created, player relocated), returns the corpse + location ids.
    - **combat_modifier** — a `combat_modifier > 1` lowers `effSuccess` (a roll that would win
      at clear weather loses under a storm).
    - **rejections** — wrong biome, wrong kind, zero spawns, not at a location.
    - **no-respawn loss** → `escaped` (killPlayer can't run).
- `/hunt`, `/pillage`, and the `/gm encounter`/`/gm spawn` subcommands are thin adapters,
  verified manually.

## Decisions (settled)

- **Resolution:** a lightweight risk roll (no HP/turn-based combat); success scaled by weather
  `combat_modifier`; deterministic with injected `rng`.
- **Pacing:** per-location **depleting spawn pools** that lazily regenerate (the 3B node
  pattern); a spawn is consumed only on a win; no per-player cooldown.
- **Death:** a loss rolls `death_chance` → `killPlayer` (4A-1 corpse + respawn) or escape
  wounded.
- **Loot:** per-entry independent drop chances → `giveItem`.
- **Commands:** separate `/hunt` (monster) and `/pillage` (ruin) sharing one pure resolver.
- Gear bonus, cooldowns, and `loot_modifier`-scaled loot are seams.
