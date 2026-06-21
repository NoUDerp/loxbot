# loxbot — Phase 1: Living World Core

**Date:** 2026-06-21
**Status:** Approved design, ready for implementation planning
**Builds on:** the existing discord.js v14 + TypeScript scaffold (auto-discovered
commands/events, ESM/NodeNext, `env.ts` config validation).

## Overview

loxbot turns a Discord server into a navigable science-fiction world. Players
inhabit characters that move between **locations** (Discord channels) which are
hidden until the player is present. Phase 1 delivers the **navigation spine**:
persistence, an auto-detected world map, character registration, movement with
simulated travel time, game-master (GM) tooling, and crash-resilient operation.

Later phases (out of scope here) layer on: weather + map DM + off-world transit
(Phase 2), items/economy/crafting (Phase 3), and law/encounters (Phase 4). The
Phase 1 data model leaves clean seams for these.

## Goals

- A player can register a character (name + species) and is placed at a spawn location.
- A player sees only the location they currently occupy; all other world channels are hidden.
- A player can `/move` to a connected location, choosing a travel method; the move
  takes simulated real time during which they are in transit (see no location).
- GMs build and adjust the world primarily through ordinary Discord actions
  (creating/renaming/moving channels), backed by a small set of `/gm` commands.
- All state persists in a single, easily backed-up SQLite file.
- The bot stays up under errors, reports them to a GM channel, and never strands a
  player mid-travel across a restart.

## Non-goals (Phase 1)

Weather, `/map` DM, off-world scheduled flights, items, inventory, crafting,
economy, encounters/combat, and the law/policing system. Species is a cosmetic
label only; travel methods are available to everyone (no item gating).

## Architecture

The bot extends the existing scaffold. New subsystems, each a focused module:

- **`src/db/`** — SQLite access via `better-sqlite3`. A schema/migrations module
  and small typed repositories (`players`, `locations`, `routes`, `config`,
  `transits`). No ORM; hand-written SQL behind repository functions.
- **`src/world/`** — domain logic independent of Discord:
  - `locationSync` — reconciles DB locations with Discord channels.
  - `graph` — reachability/adjacency (same-planet default + route overrides).
  - `movement` — validates a move, computes duration, and drives the transit
    state machine.
- **`src/discord/`** — Discord-facing adapters:
  - `visibility` — grants/revokes a player's view of a location channel via
    per-user permission overwrites.
  - `errorReporter` — formats and posts errors to the GM error channel.
- **`src/commands/`** — slash commands (`/register`, `/move`, and the `/gm`
  command group), using the existing auto-discovery loader.
- **`src/events/`** — gateway listeners (`channelCreate`, `channelUpdate`,
  `channelDelete`, `guildMemberRemove`, plus the existing `interactionCreate`,
  `ready`), using the existing auto-discovery loader.

Domain logic in `src/world/` does not import discord.js; Discord effects happen
through `src/discord/` adapters. This keeps movement/graph logic unit-testable
without a live gateway connection.

## Data model (SQLite)

```
config(key TEXT PRIMARY KEY, value TEXT)
  -- spawn_location_id, error_channel_id, world_category_ids (JSON array),
  -- travel_durations (JSON {walk,bike,vehicle} in seconds)

species(name TEXT PRIMARY KEY)

players(
  user_id TEXT PRIMARY KEY,        -- Discord user id
  character_name TEXT NOT NULL,
  species TEXT NOT NULL REFERENCES species(name),
  current_location_id TEXT REFERENCES locations(id),  -- null while in transit
  state TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'retired' (left the server)
  created_at INTEGER NOT NULL
)

locations(
  id TEXT PRIMARY KEY,             -- Discord channel id
  planet TEXT NOT NULL,            -- parsed from channel name "planet-place"
  place TEXT NOT NULL,
  name TEXT NOT NULL,              -- display name (channel name)
  state TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'retired'
  created_at INTEGER NOT NULL
)

routes(
  a_id TEXT NOT NULL REFERENCES locations(id),  -- canonical: a_id < b_id (string compare)
  b_id TEXT NOT NULL REFERENCES locations(id),
  -- override of the same-planet default:
  state TEXT NOT NULL,            -- 'open' | 'cut'
  duration_override INTEGER,      -- seconds, nullable
  PRIMARY KEY (a_id, b_id)
)

transits(
  user_id TEXT PRIMARY KEY REFERENCES players(user_id),
  from_id TEXT REFERENCES locations(id),
  to_id   TEXT NOT NULL REFERENCES locations(id),
  method  TEXT NOT NULL,          -- 'walk' | 'bike' | 'vehicle'
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
)
```

**Adjacency rule:** two `active` locations are connected if they share a `planet`
AND no `routes` row marks that pair `cut`. A `routes` row with `state='open'` adds a
connection between locations that would not otherwise be linked (e.g. cross-planet
or a special shortcut). `duration_override` (when set) replaces the method's base
duration for that route. `retired` locations are never connected and never appear in
a `/move` list.

**Route directionality:** Phase 1 routes are **bidirectional**. Each route is stored
once with its endpoints in canonical order (`a_id < b_id` by string compare), so a
single `cut`/`open`/`duration_override` row governs both directions. The reachable
query for a location checks routes where it is either `a_id` or `b_id`. (One-way
routes are a deliberate later-phase extension.)

## Key flows

### World auto-detection
- `/gm world add-category <category>` records a category id in `config`.
- `channelCreate`: if the new channel is a text channel inside a world category and
  its name matches `^[a-z0-9]+-[a-z0-9_]+$`, parse `planet`/`place`, insert a
  `locations` row, and set its base permission so `@everyone` cannot view it
  (hidden by default). Malformed names are ignored with a GM-channel notice.
- `channelUpdate`: name change updates `locations.name` (and re-parses
  planet/place); moving a channel into/out of a world category registers/retires
  the location.
- `channelDelete`: prompt is not possible post-deletion, so instead deletion marks
  the location retired and posts a GM-channel warning with an `/gm location restore`
  hint; players currently there are force-moved to spawn. (A pre-delete confirmation
  is not achievable via the API; this is the safe fallback.)

### Registration
`/register name:<text> species:<choice>` → validate species exists, create the
player, grant view of the spawn location, set `current_location_id = spawn`, post
an arrival line in spawn. If no spawn location is configured (or it has been
retired), `/register` fails with an ephemeral message telling the player a GM must
set one, and posts a notice to the GM error channel; no partial player record is
created.

### Channel visibility & GM access
A world channel denies `VIEW_CHANNEL` to `@everyone` by default; the bot grants a
per-user `VIEW_CHANNEL` overwrite to a player while they occupy that location. The
configured **GM role** is granted `VIEW_CHANNEL` on every world channel (on
creation and on `/gm` reconcile) so GMs always see the whole world regardless of
where players are.

### Movement (transit state machine)
1. `/move`: build the reachable set from the player's `current_location_id` via the
   graph; present an ephemeral select menu. Reject if already in transit.
2. Player picks destination + method (buttons). Compute `duration =
   duration_override ?? travel_durations[method]`.
3. Begin transit: revoke view of `from`, set `current_location_id = null`, insert a
   `transits` row with `depart_at`/`arrive_at`, DM the player an ETA, and schedule a
   timer for `arrive_at`.
4. On arrival: grant view of `to`, set `current_location_id = to`, delete the
   `transits` row, post a flavor arrival line in `to`.

### Member departure
`guildMemberRemove`: when a registered player leaves the server, cancel any pending
transit timer, delete their `transits` row, and mark the player record retired
(retain the row so re-joining can restore their character; a future `/gm purge`
can hard-delete). Their per-user channel overwrites are dropped with the member by
Discord automatically.

### Restart reconciliation
On `ready`, scan `transits`: for rows whose `arrive_at` is in the past, complete the
arrival immediately; for rows still pending, reschedule the timer. This guarantees
no player is stranded by a restart. Timers are in-memory only; the DB is the source
of truth.

## GM toolkit (Phase 1)

`/gm world add-category|remove-category`, `/gm config spawn|error-channel`,
`/gm route cut|open <a> <b>`, `/gm route duration <a> <b> <seconds>`,
`/gm species add|remove <name>`, `/gm travel set-duration <method> <seconds>`,
`/gm move <player> <location>` (force-move), `/gm location restore <channel>`,
`/gm backup` (runs `VACUUM INTO` to a timestamped file). All `/gm` commands require
a configurable GM role.

## Error handling & reliability

- Process-level `unhandledRejection` and `uncaughtException` handlers log, report to
  the GM error channel, and keep the process alive for operational errors.
- discord.js client `error`/`warn` events are reported, not fatal.
- Every command and event handler runs inside try/catch; failures reply to the user
  (ephemeral) where applicable and post a detailed embed to the GM error channel.
- The README documents running under systemd or pm2 for automatic restart on a hard
  crash — the bot reconciles transit state on the next `ready`.

## Discord constraints honored

- **No channel renames for state.** "Appear/disappear" is per-player permission
  overwrites on permanent channels; no rate-limited renames, no lost history.
- **Permission overwrite ceiling** (~500 per channel) is ample for a small server;
  if a single location ever needs more concurrent occupants than that, Phase 2+
  would switch that channel to role-based gating. Noted, not addressed in Phase 1.

## Testing

- Unit tests (no live gateway) for: `world/graph` adjacency (same-planet, cut, added
  route, duration override), `world/movement` duration computation and transit
  state transitions, and the repositories against an in-memory SQLite database.
- A restart-reconciliation test: seed `transits` rows (past and future `arrive_at`)
  and assert the reconciler completes/reschedules correctly.
- Discord adapters (`visibility`, `errorReporter`) are thin and verified manually in
  a test guild; their logic is kept minimal so the testable core lives in `world/`.

## Open implementation choices (decided)

- Travel methods (walk/bike/vehicle) are available to all players in Phase 1; item
  gating deferred to Phase 3.
- Species is a cosmetic label in Phase 1; species powers deferred to later phases.
