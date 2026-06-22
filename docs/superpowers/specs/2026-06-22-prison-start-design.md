# loxbot — Phase 2D: Starting Locations & Prison World

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (spawn config, registration, world graph/movement, per-player
visibility) and 2C (transit `/board`). Independent of weather/map.

## Overview

New characters begin **imprisoned** in a designated **prison planet**: `/register`
drops them in one of several configured **cells** (spawn points), and while
imprisoned they can `/move` freely among the prison planet's locations but cannot
leave it or board off-world flights. A GM clears the "charge" with `/gm release`,
which frees the character to the wider world. The release path is a single,
general operation (the **earned-release seam**) so a future gameplay condition can
free a character through the same code. When no prison is configured, registration
falls back to Phase 1's single free spawn.

## Goals

- New characters spawn imprisoned at a random configured cell when a prison is set up.
- Imprisoned characters are confined to the prison planet (movement + transit gated).
- A GM can release a character; release reopens the full world to them.
- Release is one general operation reusable by future earned-release gameplay.
- Backward compatible: with no prison configured, registration uses the Phase 1 free
  spawn and characters are never imprisoned.

## Non-goals (this slice)

Timed/automatic sentences (auto-release scheduler) — GM/earned release only. Multiple
distinct prisons (a single prison planet). Multiple *free* spawn points (the multiple
points here are the prison cells; free multi-spawn can come later). Wiring any
gameplay-earned release (seam only — no tasks/items referenced).

## Architecture

Pure logic + thin command edits, matching every prior slice.

- **`src/db/repositories/players.ts`** (modify) — add `imprisoned` (and nullable
  `charge`) to `PlayerRow` + `createPlayer`; add `setImprisoned(db, userId, value, charge?)`.
- **`src/db/repositories/config.ts`** (modify) — typed accessors for `prison_planet`
  and the `prison_spawn_locations` list (JSON array, add/remove/list helpers like the
  existing world-category set).
- **`src/world/prison.ts`** (new, pure) — `startingPlacement(db, rng)`,
  `isImprisoned(db, userId)`, `releasePlayer(db, userId)`, `reachableForPlayer(db, userId)`,
  `canBoardTransit(db, userId)`.
- **`src/commands/register.ts`** (modify) — use `startingPlacement` (inject `Math.random`);
  set `imprisoned` on the created player.
- **`src/commands/move.ts`** (modify) — build the destination menu from
  `reachableForPlayer` instead of `getReachable`.
- **`src/commands/board.ts`** (modify) — reject when `!canBoardTransit`.
- **`src/commands/gm.ts`** (modify) — `/gm prison planet|cell add|cell remove|list` and
  `/gm release`.

Pure `world/prison.ts` has no discord.js and is unit-tested against in-memory SQLite;
`startingPlacement` takes an injected `rng` for deterministic tests.

## Data model (SQLite)

```
-- players gains:
--   imprisoned INTEGER NOT NULL DEFAULT 0     (0 = free, 1 = imprisoned)
--   charge     TEXT                            (nullable; reason/flavor — reserved hook)

config keys:
  prison_planet            (the planet name treated as the prison; unset = no prison)
  prison_spawn_locations   (JSON array of location ids = cells; unset/[] = no cells)
```

Additive migration: add the two `players` columns if absent (PRAGMA-guarded, like the
Phase 2A `locations.biome` migration), and also declare them in the `CREATE TABLE`.

## Starting placement

`startingPlacement(db, rng): { locationId: string; imprisoned: boolean } | null`:
1. If `prison_planet` is set AND `prison_spawn_locations` has ≥1 entry whose location is
   active: pick one at random (`rng()` in `[0,1)`) → `{ locationId: cell, imprisoned: true }`.
2. Else if a Phase 1 `spawn_location_id` is set and active → `{ locationId: spawn, imprisoned: false }`.
3. Else `null`.

`registerCharacter` calls `startingPlacement(db, rng)` instead of reading the spawn
directly; on `null` it fails as today ("no spawn configured"). It creates the player at
`locationId` with `imprisoned`. The `/register` command passes `Math.random`; tests
inject a stub. (Retired/missing cells are skipped when choosing.)

## Containment (`world/prison.ts`, pure)

- `isImprisoned(db, userId): boolean` — the player's `imprisoned` flag.
- `reachableForPlayer(db, userId): LocationRow[]` — `getReachable(db, current)`; if the
  player is imprisoned, filter to locations whose `planet === prison_planet` (drops any
  off-planet open-route neighbors). Free players get unfiltered `getReachable`.
- `canBoardTransit(db, userId): boolean` — `false` while imprisoned (off-world flights
  are unreachable until release), `true` otherwise.
- `/move` builds its menu from `reachableForPlayer` (so an imprisoned character can never
  select an off-prison destination, and `beginTransit`'s own reachability check is never
  reached with one). `/board` replies "You can't board a flight while imprisoned." when
  `!canBoardTransit`.

Containment is enforced at the command/world-helper layer; Phase 1 `movement.ts` and the
graph are unchanged.

## Release

`releasePlayer(db, userId): void` — sets `imprisoned = 0` and clears `charge`. This is
the single release path:
- **`/gm release player:<user>`** calls it (GM control, now).
- The **earned-release seam**: a future gameplay condition (a served task, a key item —
  Phase 3/4) calls the same `releasePlayer`. Nothing gameplay-specific is referenced in
  this slice.

A released character immediately gets the full world back (their next `/move` /
`reachableForPlayer` is unfiltered; `/board` works).

## GM tooling

- `/gm prison planet planet:<name>` — set the prison planet.
- `/gm prison cell add location:<channel>` / `cell remove location:<channel>` — manage
  spawn cells (`prison_spawn_locations`).
- `/gm prison list` — show the prison planet and its cells.
- `/gm release player:<user>` — free a character.
All `isGm`-gated.

## Error handling & reliability

- All new logic is synchronous, pure, and request-scoped; failures surface via the
  existing command try/catch + `errorReporter`.
- No new timers (no auto-release this slice), so nothing to reconcile on restart;
  `imprisoned` is persisted DB state.
- `setImprisoned`/`releasePlayer` are idempotent UPDATEs.

## Testing

- Unit (in-memory SQLite, injected rng): `startingPlacement` (random cell + imprisoned
  when prison configured; free spawn fallback; null when nothing configured; skips
  retired cells); `isImprisoned`; `reachableForPlayer` (imprisoned → only prison-planet
  locations, off-planet open routes excluded; free → full `getReachable`);
  `canBoardTransit` (false imprisoned, true free); `releasePlayer` (clears flag + charge,
  reachability/boarding reopen). Player repo round-trip of `imprisoned`/`charge`. Config
  prison-planet + cells accessors.
- `/register`, `/move`, `/board`, `/gm` edits are thin adapters, verified manually.

## Decisions (settled)

- Start model: **prison start + multiple cells** — every new character spawns
  imprisoned at a random cell (when a prison is configured).
- Prison scope: **a single designated planet**; imprisoned = confined to it.
- Release: **GM `/gm release` now**, with a general `releasePlayer` **earned-release
  seam** for later gameplay.
- **No timed sentences** this slice; free multi-spawn deferred; backward-compatible free
  fallback when no prison is set.
