# loxbot — Phase 2B: Map System

**Date:** 2026-06-21
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (locations, world graph, movement, repositories) and Phase 2A
(weather — specifically the per-condition `discovery_modifier` hook, which this slice
finally consumes).

## Overview

Players get a private, fog-of-war `/map`: they only know locations they've
discovered, and the map grows as they explore. Discovery is **deterministic** —
arriving somewhere reveals that location and all its topological neighbors,
permanently. Weather does not gate *what* is revealed; instead each discovered
location's **detail** is gated by its own current weather's `discovery_modifier`
(a storm-bound place reads as "conditions unknown"). The map is grouped by planet,
shows weather-adjusted travel times for immediate neighbors, and is delivered by DM
(falling back to an ephemeral reply if DMs are closed).

## Goals

- Each player has persistent, per-player fog-of-war discovery state.
- Arriving at a location reveals it and its topological neighbors (permanent).
- `/map` renders the player's full discovered subgraph, grouped by planet, with a
  character-status line.
- A discovered location's detail (current weather + travel times) is shown only when
  its own `discovery_modifier` meets a configurable threshold; otherwise it reads
  "conditions unknown".
- Travel times shown for immediate neighbors are weather-adjusted (the Phase 2A
  worst-of multiplier); blocking weather shows "blocked by weather" instead.
- Delivered privately (DM, ephemeral fallback).

## Non-goals (this slice)

Map images / canvas rendering. A middle "approximate" detail tier (only clear/murky).
Multi-hop pathfinding or "route to a far location" (travel times are shown only for
immediate neighbors). Probabilistic discovery (discovery is deterministic this slice).
Sharing/trading map knowledge between players.

## Architecture

Pure core (no discord.js, unit-tested against in-memory SQLite) + thin Discord
command, matching the Phase 1/2A pattern.

- **`src/db/repositories/playerDiscoveries.ts`** — storage: `addDiscovery`,
  `hasDiscovery`, `listDiscoveries`.
- **`src/world/graph.ts`** (modify) — extract pure `getNeighbors(db, fromId)`
  (topology only: same-planet-not-cut + open routes, ignoring weather) and refactor
  the existing `getReachable` to be `getNeighbors` minus weather (origin-blocked → [],
  drop weather-blocked destinations). No behavior change to `getReachable`.
- **`src/world/discovery.ts`** — `recordDiscovery(db, userId, locationId, now)`:
  marks `locationId` and each `getNeighbors(locationId)` discovered for the player
  (idempotent). Pure.
- **`src/world/mapView.ts`** — `buildMapModel(db, userId): MapModel` (pure structured
  data: status + planets → entries with detail tier, weather, travel times) and
  `renderMapText(model): string` (pure formatting). Split so the data and the
  formatting are independently testable.
- **`src/commands/map.ts`** — `/map`: defensively `recordDiscovery` for the player's
  current location, `buildMapModel` + `renderMapText`, DM the player; on DM failure,
  reply ephemerally with the same text plus a note.
- **`src/commands/gm.ts`** (modify) — add `/gm map detail-threshold <value>` setter.
- Discovery hooks added to: `world/movement.ts` `completeTransit` (arrival),
  `commands/register.ts` (spawn), `commands/gm.ts` `/gm move` (force-move).

## Data model (SQLite)

```
player_discoveries(
  user_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  discovered_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, location_id)
)

config key:
  map_detail_threshold   (default 0.5)
```

## Discovery

`recordDiscovery(db, userId, locationId, now)`:
1. `addDiscovery(userId, locationId, now)`.
2. For each `nbr` in `getNeighbors(db, locationId)`: `addDiscovery(userId, nbr.id, now)`.

`addDiscovery` is an idempotent `INSERT ... ON CONFLICT(user_id, location_id) DO
NOTHING` (first-discovery timestamp is preserved). Discovery is **permanent** — never
removed when a location is later weather-blocked or the player leaves.

Called from:
- `completeTransit` (on arrival at the destination).
- `/register` (after placing the player at spawn).
- `/gm move` (after force-moving a player).
- `/map` (defensive: ensures the current location + neighbors are recorded, so players
  who predate this feature, or who were force-placed by older code, still get a map).

`getNeighbors` (not `getReachable`) is used so a neighbor that is currently
weather-blocked is still *discovered* (you can see the stormy place exists; you just
can't travel into it right now).

## Map model & rendering

`buildMapModel(db, userId)` produces:
- **status**: character name, species, and either `at <location>` or
  `in transit to <location>, arriving in ~<n>s` (computed from the player's transit
  row when present).
- **planets**: discovered locations grouped by `planet`, each entry carrying:
  - `name`, `place`, `isCurrent`
  - `detail`: `'clear'` or `'murky'` — `'clear'` when the location has no weather, or
    its current condition's `discovery_modifier >= map_detail_threshold`; else
    `'murky'`.
  - When `clear`: the current weather (emoji + condition name). When `murky`:
    omitted ("conditions unknown").
  - `travel`: present only for locations adjacent to the player's current location.
    If reachable now → per-method weather-adjusted durations (`computeDuration` for
    walk/bike/vehicle). If a blocking condition is in effect at either endpoint →
    `'blocked'`. Non-adjacent discovered locations carry no `travel`.

Discovered locations that no longer exist or have been retired (no active
`locations` row) are omitted from the model — a player's discovery record persists,
but a deleted place doesn't appear on the map.

`renderMapText(model)` formats the grouped, planet-sorted text (the approved
"grouped by planet" layout) with the status line. The current location is marked
`(you)` and always rendered at full detail regardless of its own weather (you are
physically there).

Detail rule precedence: the player's **current** location is always `clear`-detail;
all other discovered locations follow the `discovery_modifier` vs threshold rule
using *their own* current weather.

## Delivery

`/map` (no options): build + render, then attempt `user.send(text)` (DM). On success,
reply ephemerally "📬 Sent your map by DM." On DM failure (DMs disabled), reply
ephemerally with the full map text and a note that DMs are closed. The command never
throws to the user (the existing `interactionCreate` try/catch is the backstop).

## Error handling & reliability

- All new repo/world logic is synchronous and pure; failures surface through the
  existing command try/catch and `errorReporter`.
- Discovery writes are idempotent, so repeated arrivals / `/map` calls are safe.
- No new timers or background work; `/map` is request-scoped.
- `recordDiscovery` in `completeTransit` runs inside the existing arrival flow; a
  discovery write failure must not abort the arrival (wrap defensively / it is a
  plain DB insert that won't fail under normal operation).

## GM tools

`/gm map detail-threshold <value>` — sets `map_detail_threshold` (a number in 0..1).
Gated by the existing `isGm` check.

## Testing

- Unit (in-memory SQLite): `playerDiscoveries` repo round-trip + idempotency;
  `getNeighbors` topology (same-planet, cut excluded, open route added, weather
  ignored) and that `getReachable` still behaves as before; `recordDiscovery` marks
  self + neighbors and is idempotent; `buildMapModel` — fog-of-war (only discovered
  shown), grouping by planet, current-location full detail, murky vs clear by
  threshold, travel present only for neighbors, `blocked` under blocking weather,
  in-transit status; `renderMapText` formatting of a representative model.
- `commands/map.ts` DM/ephemeral handling is a thin adapter, verified manually in a
  test guild.

## Decisions (settled)

- Discovery model: **fog-of-war, grows by exploring**.
- Discovery mechanic: **deterministic** — arrival reveals self + topological
  neighbors; weather does **not** gate reveals.
- Detail fuzzing: **each location's own weather** gates its detail via
  `discovery_modifier` vs `map_detail_threshold`; **two tiers** (clear/murky).
- Layout: **grouped by planet**.
- Delivery: **DM with ephemeral fallback**.
