# loxbot — Phase 2C: Off-world Transit System

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (locations, movement, per-player channel visibility, the
restart-reconcile pattern). Independent of 2A weather / 2B map, though it reuses the
same injected-deps architecture.

## Overview

Long-distance / off-world travel happens via **scheduled group flights** on a shared
**vehicle channel**, instead of the local `/move` list. A player `/move`s to a
**departure hub** (a normal location a route departs from), `/board`s the next flight
during its boarding window, and at departure is sealed into the route's vehicle
channel for the flight's duration (time to roleplay en route). On arrival everyone is
moved to the destination location and the vehicle is revoked. Each route runs a
**perpetual timetable** on its **own** vehicle channel; departures happen on schedule
and are a silent no-op when nobody boarded. The whole system is restart-safe (DB is
truth; a tick + `ready` reconcile rebuild all timers).

The departure model carries a `kind` so that a future **charter** departure (Phase 3:
a starship-owner triggering an on-demand, fuel-gated flight) reuses the same
flight/boarding/arrival machinery.

## Goals

- GMs define routes: `hub → destination`, a vehicle channel, and timings
  (`flight_duration`, `departure_interval`, `boarding_window`).
- Each route runs a perpetual schedule on its own vehicle channel; empty departures
  are silent no-ops.
- A player at a hub can `/board` the next flight during the boarding window.
- At departure, boarded players still at the hub are sealed into the vehicle channel
  (per-user view), roleplay during the flight, and on arrival are moved to the
  destination (Phase 1 visibility flow).
- The system survives restarts: in-flight flights complete, schedules roll forward.
- Off-world routes stay OUT of the local `/move` list.

## Non-goals (this slice)

Passenger capacity limits. Fares / ticket costs (economy → Phase 3). Player-owned
starships, fuel, and on-demand **charter** departures (Phase 3 — only the seam is
designed here). Multiple routes time-slicing one shared channel (per-route channels
only). Seat selection, layovers, or multi-leg itineraries.

## Architecture

Pure flight state machine + injected adapter, matching `movement`/`weather`.

- **`src/db/repositories/transitRoutes.ts`** — route definitions + per-route schedule
  state (`next_departure_at`).
- **`src/db/repositories/flights.ts`** — the active flight per route (phase, depart/
  arrive timestamps) and the passenger manifest.
- **`src/world/transit.ts`** — PURE state machine (no discord.js): `tickTransit(deps)`
  (process due boarding/departure/arrival events for all routes), `boardFlight(deps,
  userId, routeId)` (manifest a player), `reconcileTransit(deps)` (startup recovery),
  and helpers (`routesFromHub`, current flight/aboard lookups). Side effects flow
  through an injected `TransitDeps`.
- **`src/discord/transitDeps.ts`** — builds the real `TransitDeps` from a live client
  (visibility grant/revoke on the vehicle channel, DM/announce, move-passenger-to-
  destination via the Phase 1 visibility helpers, a timer/now source).
- **`src/commands/board.ts`** — `/board` (select-menu when a hub has multiple routes).
- **`src/commands/gm.ts`** (modify) — `/gm transit route add|remove|list|depart`.
- **`src/events/ready.ts`** (modify) — `reconcileTransit` + start the transit tick.
- **`src/world/movement.ts` / `src/world/mapView.ts`** (modify) — `/move` rejects an
  aboard player; `/map` shows aboard-flight status.

Pure logic in `src/world/transit.ts` stays discord.js-free and is unit-tested against
in-memory SQLite. Time is injected (`now`).

## Data model (SQLite)

```
transit_routes(
  id TEXT PRIMARY KEY,                 -- generated id (e.g. hub:dest or a uuid-ish)
  hub_location_id TEXT NOT NULL,       -- departure location
  dest_location_id TEXT NOT NULL,      -- arrival location
  vehicle_channel_id TEXT NOT NULL,    -- the shared in-flight channel for this route
  flight_duration INTEGER NOT NULL,    -- seconds
  departure_interval INTEGER NOT NULL, -- seconds between departures
  boarding_window INTEGER NOT NULL,    -- seconds before departure that boarding is open
  next_departure_at INTEGER NOT NULL   -- scheduled epoch ms of the next departure
)

flights(
  route_id TEXT PRIMARY KEY REFERENCES transit_routes(id),
  kind TEXT NOT NULL DEFAULT 'scheduled',  -- 'scheduled' | 'charter' (charter = Phase 3)
  phase TEXT NOT NULL,                       -- 'boarding' | 'in_flight'
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
)

flight_passengers(
  route_id TEXT NOT NULL REFERENCES transit_routes(id),
  user_id TEXT NOT NULL,
  PRIMARY KEY (route_id, user_id)
)
```

The active flight is keyed by `route_id` (at most one per route, guaranteed by the
`departure_interval > flight_duration + boarding_window` constraint). `flights.kind`
is the charter seam.

## Flight lifecycle

Per route, driven by `tickTransit` comparing `now()` to persisted timestamps:

1. **Boarding opens** at `next_departure_at − boarding_window`: a `flights` row is
   created with `phase='boarding'`, `depart_at=next_departure_at`,
   `arrive_at=depart_at+flight_duration`. If players are present at the hub, the hub
   announces "Flight to <dest> boards now — `/board`." (Silent otherwise.)
2. **`/board`** during the window adds `(route_id, user_id)` to `flight_passengers`.
3. **Departure** at `depart_at`: for each manifested user **still located at the hub**,
   set `current_location_id = NULL` and grant the vehicle channel view; drop the rest
   from the manifest. Set `phase='in_flight'`. Announce in the vehicle (if any
   boarded) "Departing — arriving in <flight_duration>s." Advance
   `next_departure_at += departure_interval`. If nobody boarded, it's a silent no-op
   (still advance the schedule and clear the flight).
4. **Arrival** at `arrive_at`: for each passenger, grant destination view, set
   `current_location_id = dest`, revoke the vehicle view, post a flavor arrival line
   in the destination; clear the manifest and the `flights` row.

All passenger moves reuse the Phase 1 per-user visibility helpers. Per-passenger
side-effect failures are isolated (try/catch + report) so one bad passenger can't
strand the rest.

## Boarding & in-flight rules

- `/board` requires being at a hub during a boarding window; otherwise it replies with
  the next departure time (ephemeral). A hub with multiple routes shows a select menu
  (same UX as `/move`).
- A manifested player who `/move`s away before departure is silently dropped at
  departure (only players still at the hub fly).
- **In flight**: `current_location_id` is null and the player holds a per-user vehicle
  overwrite. `/move` rejects with "You're aboard a flight to <dest>." `/map` shows
  "Aboard a flight to <dest> (~Ns)". (The vehicle is a channel, not a world location,
  so it never appears in `/map`'s graph, `getNeighbors`, or discovery.)
- A flight passenger has no Phase 1 `transits` row, so transit reconciliation and
  flight reconciliation are independent.

## Restart safety

On `ready`, `reconcileTransit(deps)`:
- For each `flights` row whose `arrive_at <= now`: complete the arrival immediately
  (move passengers to the destination, revoke vehicle, clear).
- For each `flights` row still pending (`in_flight`, arrive in the future): leave it;
  the tick will arrive it on time.
- For a `boarding`-phase flight whose `depart_at` passed during downtime: process the
  departure now (or, if `arrive_at` also passed, the full arrival).
- For every route, roll `next_departure_at` forward by `departure_interval` until it is
  in the future (missed empty departures during downtime are skipped).
Then start the single transit tick interval (config `transit_tick_seconds`, default
15). DB is the source of truth; timers are always reconstructable.

## GM & player commands

- **`/board`** — player; board the next flight from the current hub.
- **`/gm transit route add hub:<location> destination:<location>
  vehicle:<channel> duration:<sec> interval:<sec> boarding-window:<sec>`** — creates a
  route; validates `interval > duration + boarding-window`; hides the vehicle channel
  from `@everyone` and grants the GM role view (like locations); seeds
  `next_departure_at = now + interval`.
- **`/gm transit route remove route:<id>`**, **`/gm transit list`**,
  **`/gm transit depart route:<id>`** (force an immediate departure for testing/events).
All `/gm` paths require the existing `isGm` gate.

## Error handling & reliability

- Per-passenger boarding/arrival side effects are wrapped so one failure can't abort
  the flight; failures go to the existing `errorReporter`.
- The tick wraps each route's processing in try/catch so one route can't halt the rest.
- Boarding writes are idempotent (PK on `(route_id, user_id)`).
- No frequent channel renames; the vehicle channel uses persistent per-user view +
  posted messages, honoring the Discord rate-limit constraints.

## Testing

- Unit (in-memory SQLite, injected `now`/deps): route + schedule repos; `boardFlight`
  (manifest, window enforcement, hub-presence requirement); `tickTransit` (boarding
  opens, departure seals only hub-present manifest + grants vehicle, drops wanderers,
  silent-empty no-op, arrival moves passengers + revokes + advances schedule);
  `reconcileTransit` (completes arrived flights, processes missed departures, rolls
  schedules forward). Side-effect ordering (DB committed before Discord effects, as in
  movement) is asserted via fake deps.
- `/board`, `/gm transit`, and `transitDeps` are thin adapters, verified manually.

## Charter seam (Phase 3) — and the fuel rule

`flights.kind` distinguishes `scheduled` from a future `charter`. A charter departure
(starship owner, on demand) will: validate ship ownership + **consume fuel** (Phase 3
items/mining), create a `flights` row with `kind='charter'` on an ad-hoc vehicle, and
reuse the exact departure/in-flight/arrival code paths. Nothing in this slice
references ships or fuel.

**Fuel rule:** the public **scheduled shuttle is always free — it never costs fuel.**
Fuel is consumed *only* when a player uses **their own ship** (the Phase 3 charter
departure). This slice ships the free scheduled service; the fuel-gated charter is the
Phase 3 extension via the `kind` seam.

## Decisions (settled)

- Default departures are **scheduled** (perpetual timetable) and **always free — no
  fuel**; **charter** (own ship, on demand, **fuel-consuming**) is a Phase 3 extension
  via the `kind` seam.
- **One vehicle channel per route**; perpetual schedule, **silent when empty**.
- `/board` requires being at the hub and still present at departure; wanderers dropped.
- In-flight `current_location_id` is **null**; the vehicle is a channel, not a world
  location.
- Restart-safe via persisted timestamps + `ready` reconcile + a single tick.
