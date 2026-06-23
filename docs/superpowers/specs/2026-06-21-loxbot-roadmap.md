# loxbot — Vision & Phase Roadmap

**Date:** 2026-06-21
**Status:** Living document. Captures the full product vision and the planned
phases so nothing is lost between work sessions. Each phase gets its own detailed
design spec + implementation plan when it is started.

Phase 1 (Living World Core) has a full spec:
[2026-06-21-living-world-core-design.md](./2026-06-21-living-world-core-design.md).
This document is the umbrella vision and the high-level plan for Phases 2–4.

## The vision

A Discord server run by the bot as a **living science-fiction world**. Players
inhabit characters (many species — aliens, anthropomorphic engineered beings,
humans) and explore planets and specific places. The world is **hidden unless
players are present**: you only see the location you currently occupy. Movement,
discovery, weather, items, law, and conflict are all mediated by the bot through
native Discord features (channels, roles, permissions, components, DMs).

### Design philosophy: journey vs. prize

Both matter, and they reinforce each other. The **journey** is the experience —
growth, knowledge, the story of *how*. The **prize** only has meaning if it is
rare, has history, is powerful, or can be shown off, traded, or stolen. The
foundational move that makes both real: **items of collection that are
transferable, sellable, and stealable.** That turns a predictable journey into a
meaningful, contested one. The recurring, non-interfering challenges that generate
journeys are **monster slaying** and **ruins pillaging** — each dangerous and
rewarding in its own way.

### Server channel budget

Keep non-roleplay channels minimal: **2 staff channels + 1 welcome channel**.
Everything else is world locations, so we maximize channels available for play.

## Phase 1 — Living World Core (specced separately)

Persistence (SQLite), category-based location auto-detection, character
registration (name + species), `/move` with simulated travel time via per-player
channel visibility, GM toolkit, and crash-resilient transit reconciliation.

## Phase 2 — Atmosphere & Map

Makes the world feel alive and navigable. Decomposed into independent slices, each
its own spec → plan → build:

- **2A — Weather System** *(specced: [2026-06-21-weather-system-design.md](./2026-06-21-weather-system-design.md))*.
  Per-location, biome-driven weather via a weighted Markov model on a GM-tunable
  interval; locale-appropriate ("dangerous planets" = harsher biomes); restart-safe.
  Bot-reported via an **edited pinned embed** + transient auto-deleted in-channel
  announcements + `/weather` — NOT channel-name emoji (rate-limit/desktop issues).
  **Affects gameplay:** travel is wired now (worst-of origin/destination multiplier;
  storms can block routes); each condition also carries `combat_modifier` /
  `loot_modifier` fields stored now and **consumed by Phases 4/3** when those land.
  GM-only terraforming (change a location/planet biome) and catalog management.
  Adjustable place properties are realized here as biome + per-condition modifiers.
- **2B — Map** *(specced: [2026-06-21-map-system-design.md](./2026-06-21-map-system-design.md))*.
  Private fog-of-war `/map` (DM, ephemeral fallback): players know only locations
  they've discovered; arriving reveals a location + its topological neighbors
  (permanent, deterministic). Grouped by planet, weather-adjusted travel times for
  immediate neighbors. **Consumes the Phase 2A `discovery_modifier` hook**: each
  location's detail (weather + travel times) is gated by its own weather —
  storm-bound places read "conditions unknown". Two detail tiers (clear/murky).
- **2C — Off-world / long-distance transit** *(specced: [2026-06-22-transit-system-design.md](./2026-06-22-transit-system-design.md))*.
  Scheduled group flights on a per-route **vehicle channel**: `/move` to a hub →
  `/board` during the boarding window → sealed into the vehicle channel for the
  flight (roleplay en route) → moved to the destination on arrival. Perpetual
  timetable, silent when empty; restart-safe; status posted as messages (no renames);
  off-world routes stay out of the local `/move` list. The departure model carries a
  `kind` seam so a Phase 3 **charter** departure plugs into the same machinery.
- **2D — Starting locations & prison world** *(specced: [2026-06-22-prison-start-design.md](./2026-06-22-prison-start-design.md))*.
  New characters spawn **imprisoned** at a random **cell** on a designated **prison
  planet**; while imprisoned they `/move` only within the prison and can't board
  off-world flights. **`/gm release`** frees them; the release path is a general
  **earned-release seam** a future gameplay condition can reuse. Falls back to Phase 1's
  single free spawn when no prison is configured. (Timed sentences + free multi-spawn
  deferred.)

## Phase 3 — Economy & Items

Makes journeys matter by making prizes real. Decomposed into ordered slices (each its
own spec → plan → build), foundation first:

- **3A — Items & Inventory** *(specced: [2026-06-22-items-inventory-design.md](./2026-06-22-items-inventory-design.md))*.
  The foundation everything else needs. GM item catalog (rarity/value/`kind`/`max_stack`);
  **hybrid** items — fungible stacks AND `unique` instanced items with a provenance
  **history** log; a unified **holder** model (player or location) powering `/drop` +
  `/pickup`; `/inventory`; GM `/gm item define|remove|list|give|take`. `kind='fuel'` is
  the fuel item type; `value` feeds the market.
- **3B — Resource gathering / mining** *(specced: [2026-06-22-resource-gathering-design.md](./2026-06-22-resource-gathering-design.md))*.
  Locations yield materials via `/mine` + `/gather`: **per-biome resource templates** with
  per-location **shared depleting nodes** that regenerate while idle. Harvesting is a
  **fixed-duration timed session** that auto-deposits (casual-friendly); concurrent miners
  **split a node's yield proportional to their mining time** (settled at each start/stop
  event), restart-safe via the transit reconcile pattern. Consumes weather's
  **`loot_modifier`** hook (bad weather → worse haul) and 3A's `giveItem`.
- **3C — Transfer, trade & theft** *(specced: [2026-06-22-trade-theft-design.md](./2026-06-22-trade-theft-design.md))*.
  Player-to-player **give** (one-way), **trade** (propose/accept barter, atomic swap), and
  **steal** (chance + catch risk; success peeks-then-picks the victim's inventory, a caught
  attempt is public and recorded as the Phase 4 "wanted" seam). All co-located; reuses 3A's
  promoted holder-move primitives + history (`given`/`traded`/`stolen`); `rng` injected.
  Currency-based buy/sell stays in 3E.
- **3D — Crafting** *(specced: [2026-06-22-crafting-design.md](./2026-06-22-crafting-design.md))*.
  GM-authored **recipes** (multi-input → multi-output, optional `required_biome`); `/craft`
  instantly + atomically consumes inputs and produces outputs (reusing 3A `takeItem`/
  `giveItem`, unique outputs get provenance history); deterministic, validate-before-consume.
  Public recipes (no per-player learning yet); currency/market stays in 3E.
- **3E — Economy / market** *(specced: [2026-06-22-economy-market-design.md](./2026-06-22-economy-market-design.md))*.
  A per-player credit **balance** + **per-location shops** with **finite, lazily-restocking
  stock** (the 3B node pattern); prices default to `item_defs.value × `GM margins (buy≥sell
  spread), overridable per item. `/balance` `/buy` `/sell` (atomic balance+stock+inventory,
  reusing 3A `giveItem`/`takeItem`); `/gm shop ...` + `/gm grant`. Fungible items only;
  shop credits infinite + currency transfer/steal are seams.
- **3F — Starships & fuel → charter transit** *(specced: [2026-06-22-starships-charter-design.md](./2026-06-22-starships-charter-design.md))*.
  A **ship** = a `kind='ship'` unique item + per-type **`ship_specs`** (fuel/speed multipliers);
  **fuel** = a GM-configured item; routes get a base `charter_fuel_cost`. `/charter` flies an
  existing route from your hub **on demand**, **solo**, burning `ceil(cost×fuel_mult)` fuel over
  `round(duration×speed_mult)`. Reuses the **Phase 1 per-player transit** (`completeTransit`/
  `reconcile`) via a behavior-preserving `startTransit` extraction — NOT the 2C route-flight slot.
  Consumes 3A `takeItem` + 2D `canBoardTransit`. **Scheduled shuttles stay free — only your own
  ship burns fuel.**

## Phase 4 — Conflict & Law

Decomposed into independent slices (each its own spec → plan → build), like Phases 2–3.

- **4A — Encounters** (monster slaying & ruins pillaging: the repeatable, non-interfering
  challenges that generate journeys and distribute valuable items). Itself two slices:
  - **4A-1 — Death & Corpses** *(specced: [2026-06-22-death-corpses-design.md](./2026-06-22-death-corpses-design.md))*.
    A reusable death foundation: a new `'corpse'` holder type (reusing the 3A item tables +
    move primitives); `killPlayer` moves the dead character's whole inventory onto a corpse at
    the death spot and respawns them (empty) at a configured `respawn_location_id`; `/loot`
    recovers items from corpses (yours or a rival's — "loot the body"); corpse = resurrection
    seam. `/gm kill` drives it.
  - **4A-2 — Encounters** *(specced: [2026-06-22-encounters-design.md](./2026-06-22-encounters-design.md))*.
    Per-biome monster/ruin definitions + per-location **depleting spawn pools** (lazy regen, the
    3B mining pattern) + per-item-chance loot tables; `/hunt` & `/pillage` resolve a
    **lightweight risk roll** (`effSuccess = success_chance ÷ weather combat_modifier`; win →
    consume a spawn + roll loot via `giveItem`; loss → death-chance roll → **`killPlayer`** from
    4A-1, else escape wounded). `rng` injected; gear-combat bonus + `loot_modifier`-scaled loot
    are seams.
- **4B — Law & Policing** *(specced: [2026-06-23-law-policing-design.md](./2026-06-23-law-policing-design.md))*.
  A **wanted** status (a DB row with a `wanted_until` expiry, lazy like the node pattern) mirrored
  to a native, subtle Discord **role**. Two triggers: auto on **caught theft** (consumes the 3C
  `theft_log` seam) + player **`/accuse`** of a co-located character (cooldown-gated). Three
  consequences: visible status (`/wanted`), **restrictions** (can't `/board` scheduled flights —
  `/charter` on your own ship stays open; shops refuse `/buy`/`/sell`), and **lawful
  apprehension** — any co-located player may **`/apprehend`** a wanted character via the 4A-1
  `killPlayer` without becoming wanted. Three exits: expiry, apprehension (clears on death), and a
  **fine** for lower crimes (`/payfine`, split restitution-to-victim + sink). `finable=0` is the
  seam for future severe crimes (assault); introduces **member-role management** (Manage Roles +
  startup reconcile + interval sweep) for the first time.

## Cross-cutting principles (all phases)

- **Player interaction first.** Mechanics exist to create reasons for players to
  talk, tell stories, and contend with each other.
- **Use native Discord features** (roles as character properties/powers,
  permissions for visibility, components for interaction, DMs for the map) rather
  than fighting them.
- **Respect Discord limits** — no state encoded in frequent channel renames or
  channel create/delete churn; prefer permission overwrites and bot messages.
- **Reliability & backup** — single-file SQLite, easy to copy/back up; the bot is
  crash-resilient with clean error reporting to a GM channel.
- **GM-adjustable on the fly** — world properties, routes, weather, and player
  management are tunable via commands or a GM channel without redeploying.
