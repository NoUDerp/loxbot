# loxbot — Phase 2A: Weather System

**Date:** 2026-06-21
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 Living World Core (locations, world graph, movement, the
`MovementDeps`/adapter pattern, SQLite + repositories, the restart-reconcile
pattern). Phase 2B (multi-hop `/map`) is a separate spec.

## Overview

Every world location has a **biome**, and weather flows realistically within that
biome via a weighted Markov model, changing on a GM-tunable interval. Weather is
locale-appropriate (a desert never snows), persisted, restart-safe, and **affects
travel now** (slows or blocks movement). Each weather condition also carries
`combat_modifier`, `loot_modifier`, and `discovery_modifier` fields that are stored
now and **consumed by later phases** (Phase 4 combat, Phase 3 economy/loot, and
Phase 2B Map for how easily a location is discovered/mapped) — designed-for, not wired.
Weather is shown via a per-location pinned embed (edited in place), transient
in-channel announcements (auto-deleted), and a `/weather` command. GMs shape the
world's climate and terraform locations.

## Goals

- Each location can have a biome; locations with a biome have live weather.
- Weather transitions are biome-appropriate and realistic (Markov, not random jumps).
- Weather advances automatically on an interval and survives restarts.
- Travel is affected: the **worst of origin and destination** weather governs a move
  (slowest multiplier applies; either endpoint blocking blocks the move).
- Each condition carries combat/loot/discovery modifiers as data for future phases.
- GMs manage the biome/condition catalog, set planet climates, and terraform.
- Players see current weather passively (pinned embed + transient announcement) and
  on demand (`/weather`).

## Non-goals (this slice)

The multi-hop `/map` (Phase 2B). Wiring combat, loot, or discovery effects (Phases 4
/ 3 / 2B — their modifiers are stored only). Player- or item-driven terraforming. Forecasts,
seasons, or pressure-front simulation beyond the Markov model.

## Architecture

New subsystems, following Phase 1's pure-core / injected-adapter split:

- **`src/db/repositories/`** — new repos: `weatherConditions`, `biomes`
  (incl. biome→condition weights and transitions), `locationWeather`. `locations`
  gains a nullable `biome` column; a `planet_climates` table holds per-planet default
  biomes.
- **`src/world/weather.ts`** — PURE logic (no discord.js): the Markov transition
  engine (`nextCondition`, `initialCondition`) taking an injected `rng`, and the
  scheduler tick (`tickWeather`) + restart init (`initWeather`) driven by an injected
  `WeatherDeps`.
- **`src/world/weatherEffects.ts`** — PURE helpers: `effectiveCondition(db, locId)`
  and the travel math used by the graph (worst-of multiplier, blocks-travel).
- **`src/world/graph.ts`** (modify) — `getReachable` excludes blocked destinations
  and returns nothing when the origin is blocked; `computeDuration` applies the
  worst-of multiplier.
- **`src/discord/weatherDisplay.ts`** — thin adapter: maintain the per-location
  pinned embed (create/edit), post + schedule-delete transient announcements.
- **`src/discord/weatherDeps.ts`** — build the real `WeatherDeps` from a live client.
- **`src/commands/weather.ts`** — `/weather`.
- **`src/commands/gm.ts`** (extend) — biome/condition/climate/terraform/weather
  subcommands.
- **`src/events/ready.ts`** (modify) — init weather + start the interval after login.
- **`src/events/channelCreate.ts` / `locationSync.ts`** (modify) — apply a planet's
  default biome when a location auto-registers.

Pure logic in `src/world` stays discord.js-free and unit-tested against in-memory
SQLite; Discord effects flow through `WeatherDeps`/`weatherDisplay`.

## Data model (SQLite)

```
weather_conditions(
  name TEXT PRIMARY KEY,
  emoji TEXT NOT NULL DEFAULT '',
  travel_multiplier REAL NOT NULL DEFAULT 1.0,   -- 1.0 = normal; 2.0 = twice as long
  blocks_travel INTEGER NOT NULL DEFAULT 0,      -- 0/1
  combat_modifier REAL NOT NULL DEFAULT 1.0,     -- stored; consumed by Phase 4
  loot_modifier REAL NOT NULL DEFAULT 1.0,       -- stored; consumed by Phase 3
  discovery_modifier REAL NOT NULL DEFAULT 1.0,  -- stored; consumed by Phase 2B Map
  description TEXT NOT NULL DEFAULT ''
)

biomes(
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT ''
)

biome_conditions(                                -- which conditions a biome can have
  biome TEXT NOT NULL,
  condition TEXT NOT NULL,
  base_weight INTEGER NOT NULL DEFAULT 1,        -- initial pick + transition fallback
  PRIMARY KEY (biome, condition)
)

weather_transitions(                             -- Markov edges per biome
  biome TEXT NOT NULL,
  from_condition TEXT NOT NULL,
  to_condition TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (biome, from_condition, to_condition)
)

planet_climates(
  planet TEXT PRIMARY KEY,
  default_biome TEXT NOT NULL
)

location_weather(
  location_id TEXT PRIMARY KEY,
  condition TEXT NOT NULL,
  since INTEGER NOT NULL,
  pinned_message_id TEXT                          -- nullable; recreated if missing
)

-- locations gains:  biome TEXT  (nullable; null = no weather at this location)

config keys:
  weather_interval_seconds          (default 900 = 15 min)
  weather_announcement_ttl_seconds  (default 600 = 10 min)
```

## Transition engine (pure, deterministic via injected rng)

- `initialCondition(db, biome, rng)` → weighted pick from `biome_conditions.base_weight`.
- `nextCondition(db, biome, current, rng)` → if `weather_transitions` has rows for
  `(biome, current)`, weighted-pick the `to_condition`; otherwise fall back to a
  weighted pick from `biome_conditions.base_weight`. `rng()` returns `[0,1)`; the bot
  passes `Math.random`, tests pass a stub for determinism.
- A biome with no `biome_conditions` produces no weather (treated as null/no-effect).

## Scheduler (restart-safe)

- One interval timer (every `weather_interval_seconds`) calls `tickWeather(deps)`.
- `tickWeather` iterates active locations that have a biome: compute `nextCondition`,
  write `location_weather` (condition, since), and call `deps.onChange(locationId,
  prev, next)` so the display layer updates the pinned embed and announces.
- `initWeather(deps)` runs on `ready`: for each active biome'd location lacking a
  `location_weather` row, set `initialCondition`; then start the interval. State is
  fully persisted, so a restart never loses weather — it resumes from the stored
  condition. (Like Phase 1's transit reconcile.)

## Travel effects (wired now)

`effectiveCondition(db, locationId)` returns the location's current condition row (or
null if no biome/weather). The graph consumes it:

- **`getReachable(db, fromId)`**: if the origin's effective condition has
  `blocks_travel`, return `[]` (you're weathered-in). Otherwise exclude any
  destination whose effective condition has `blocks_travel`.
- **`computeDuration(db, fromId, toId, method)`**: base duration ×
  `max(originMultiplier, destMultiplier)` — the **worst of origin and destination**.
  A location with no weather contributes multiplier `1.0` and never blocks.

Combat/loot/discovery modifiers are read by Phases 4 / 3 / 2B later; not referenced here.

## Terraforming & GM tools (GM-only this phase)

- Catalog: `/gm condition add|remove` (name, emoji, travel-multiplier, blocks-travel,
  combat-modifier, loot-modifier, discovery-modifier, description); `/gm biome add|remove`;
  `/gm biome condition <biome> <condition> <base-weight>`;
  `/gm biome transition <biome> <from> <to> <weight>`.
- Climate: `/gm planet climate <planet> <biome>` (default biome applied to that
  planet's locations as they register; existing locations unaffected unless
  terraformed).
- Terraform: `/gm weather terraform <location> <biome>` (changes a location's biome,
  shifting future weather; re-initializes its current condition);
  `/gm weather terraform-planet <planet> <biome>` (all that planet's active
  locations); `/gm weather set <location> <condition>` (force current condition).
- Tuning: `/gm weather interval <seconds>`, `/gm weather announce-ttl <seconds>`.
- `/gm weather seed-defaults`: seed a small starter catalog (a few biomes/conditions
  with transitions) so the system works out of the box.

## Display

- **Pinned embed per location** (`weatherDisplay.updatePinned`): on first weather and
  on each change, create or **edit in place** a pinned embed showing condition, emoji,
  effect summary (travel impact), and biome. `pinned_message_id` is stored; if the
  message is missing (deleted/old), recreate it. Editing a bot message is not subject
  to the channel-rename rate limit.
- **Transient announcement** (`weatherDisplay.announceChange`): on change, if the
  location has players present, post a short message ("The skies over the tavern turn
  to *storm* ⛈"), and schedule its deletion after `weather_announcement_ttl_seconds`
  (in-memory best-effort timer; an orphaned message after a crash is harmless).
- **`/weather`**: replies (ephemeral) with the player's current location condition,
  emoji, biome, and active travel effect.

## Error handling & reliability

- The weather interval and display calls are wrapped so a single location's failure
  (e.g. a deleted channel) is reported via the existing `errorReporter` and does not
  halt the tick for other locations.
- Weather state is DB-truth; the interval is reconstructed on `ready`. Announcement
  deletion timers are best-effort and not persisted.
- All new GM mutations require the existing `isGm` gate.

## Testing

- Unit (in-memory SQLite, injected rng): `nextCondition` honors transition weights and
  falls back to base weights; `initialCondition` weighting; biome with no conditions →
  null; `effectiveCondition`; travel math (`computeDuration` worst-of multiplier;
  `getReachable` excludes blocked destinations and returns `[]` when origin blocked).
- `tickWeather`/`initWeather` with fake `WeatherDeps`: advances persisted state, calls
  `onChange`, initializes missing rows on startup.
- Repositories round-trip tests, including reactivation/upsert paths.
- `weatherDisplay`/`weatherDeps` are thin adapters, manually verified in a test guild.

## Decisions (settled)

- Granularity: **per-location** weather (biome per location; planet climate sets
  defaults).
- Model: **per-biome weighted Markov** transitions with base-weight fallback.
- Travel effect: **worst of origin and destination** (max multiplier; either blocking
  blocks the move).
- Combat/loot/discovery: **modifier fields stored now, wired by Phases 4 / 3 / 2B**.
- Terraforming: **GM-only** this phase.
- Delivery: **edited pinned embed + transient auto-deleted announcement + `/weather`**.
