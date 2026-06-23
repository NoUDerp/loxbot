# loxbot — Phase 4B: Law & Policing

**Date:** 2026-06-23
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3C (`theft_log` + `listRecentCaught`, the steal catch path), Phase 4A-1
(`killPlayer` + corpses, the death foundation), Phase 3E (per-player credit `balance` +
`/buy`/`/sell`), Phase 2C/2D (`canBoardTransit` boarding gate), Phase 1 (players, locations,
per-player channel visibility, GM config), Phase 3F (`/charter` own-ship transit).

## Overview

The conflict capstone. Crime now has consequences: a character who commits a crime becomes
**wanted** — a temporary, GM-tunable status that other players can see, that restricts what the
criminal can do, and that any co-located player may lawfully end by **apprehending** them
(killing them via the 4A-1 death machinery). Wanted is applied two ways: automatically when a
character is **caught stealing** (the Phase 3C `theft_log` seam) and manually when a co-located
player **accuses** another (covering soft crimes like trespassing). A wanted character can wait
out the timer, be apprehended, or — for lower crimes — **pay a fine** that splits between the
victim (restitution) and a credit sink. Wanted status is mirrored to a native Discord **role**
so it shows when you click a character's name, but the **database is the source of truth** for
every mechanic. This is the first time the bot manages *member* roles (it previously only set
per-channel view permissions).

## Goals

- A `wanted` status: a DB row per character carrying the crime, a finable flag, the fine owed, an
  optional victim, and a `wanted_until` expiry. **Wanted ⟺ a row exists with `wanted_until > now`**
  (lazy expiry, no per-player timers — the settle-on-access pattern).
- **Two triggers:** auto-mark on caught theft (3C `theft_log` `caught=1`), and player `/accuse`
  of a co-located character.
- **Three consequences:** visible status (`/wanted`, native role), **restrictions** (can't board
  scheduled flights; shops refuse service), and **lawful apprehension** (any co-located player
  may `/apprehend` a wanted character via `killPlayer`, without becoming wanted themselves).
- **Three ways out:** expiry (GM-configurable duration), apprehension (clears immediately on
  death — you've paid the price, respawn clean), and **paying a fine** for finable (lower) crimes.
- Fines split: a GM-configurable fraction to the victim as restitution, the remainder to a sink.
- A native Discord **wanted role** mirror with a startup reconcile + interval sweep so the visual
  role honestly tracks DB state across restarts and expiry.
- A pure `world/law.ts` (no discord.js; `now` injected) reusing `killPlayer`, the 3E balance,
  `theft_log`, and the boarding/shop gates.

## Non-goals (this slice)

- **Severe / non-finable crimes (assault, murder).** The `finable` flag is the seam: a future
  slice can `markWanted(..., finable=0, ...)` so the fine path refuses. No general player-vs-player
  `/attack` command ships here — `/apprehend` only targets *already-wanted* characters and is
  lawful.
- **Passenger charter** (carrying a wanted fugitive on someone else's ship). `/charter` stays solo
  this slice; a wanted character can flee off-world only on their **own** ship. Passenger transit
  is a future seam.
- **Witness corroboration / proof for accusations.** Anti-griefing this slice is co-location + a
  per-accuser cooldown + cheap, short, finable accusation crimes. Evidence systems are a later seam.
- **Stacking multiple simultaneous crimes.** One active `wanted` record per character; a new crime
  overwrites it (latest crime wins) and resets the timer.
- **Bounties / reward for apprehending.** Apprehension is its own reward (loot the corpse). A GM
  bounty pool is out of scope.
- **Steal-modifier penalties.** Being wanted does *not* change steal catch-chance either direction
  (those 3C-modifier options were considered and dropped to keep scope tight).
- Police as a *granted role*. Apprehension is open to **any** co-located player (emergent vigilante
  policing), not a configured police role.

## Architecture

Repositories + a pure module + a Discord role helper + thin commands + enforcement edits at
existing call sites — matching every prior slice.

- **`src/types.ts`** (modify) — add `WantedRow`.
- **`src/db/repositories/wanted.ts`** (new) — `getWanted`, `upsertWanted`, `deleteWanted`,
  `listWanted`, plus `lastAccusedAt` / `recordAccusation` for the accuse cooldown (or reuse a
  small `accusations` log — see Data model).
- **`src/db/repositories/config.ts`** (modify) — getters/setters for `wanted_role_id`,
  `wanted_duration_ms`, `wanted_fine`, `wanted_restitution_pct`.
- **`src/world/law.ts`** (new, pure) — `markWanted`, `accuse`, `apprehend`, `payFine`,
  `clearWanted`, `getWantedStatus`, `isWanted`. No discord.js; `now` injected; reuses
  `killPlayer` (4A-1), the 3E balance repo, and `getWanted`/`upsertWanted`.
- **`src/discord/wantedRole.ts`** (new) — `addWantedRole(member, roleId)`,
  `removeWantedRole(member, roleId)`, `reconcileWantedRoles(client, db, now)`,
  `sweepExpiredWantedRoles(client, db, now)`. The only module that touches *member* roles.
- **`src/commands/wanted.ts`** (new) — `/wanted [player]`.
- **`src/commands/accuse.ts`** (new) — `/accuse`.
- **`src/commands/apprehend.ts`** (new) — `/apprehend` (public notice + view swap; mirrors the
  4A-2 encounter-death flow).
- **`src/commands/payfine.ts`** (new) — `/payfine`.
- **`src/commands/gm.ts`** (modify) — `wanted-role` / `wanted-duration` / `wanted-fine` /
  `restitution-pct` under the existing `/gm config` group; `set-wanted` / `clear-wanted` under
  the existing `/gm player` group (no new top-level `/gm` option — stays under Discord's 25 cap).
- **`src/world/trading.ts`** (modify) — on a caught steal (`caught=1`), call
  `markWanted(thief, 'theft', finable=1, fine, victim_id)`.
- **Boarding gate** (modify — 2D `canBoardTransit` and/or its callers `/board`) — reject if the
  player `isWanted`. `/charter` is deliberately **not** gated.
- **Shop path** (modify — 3E `/buy` + `/sell`, or the pure buy/sell core) — reject if the player
  `isWanted`.
- **`src/index.ts`** (modify) — call `reconcileWantedRoles` at startup and register an interval
  `sweepExpiredWantedRoles`.

Pure `world/law.ts` is unit-tested against in-memory SQLite with injected `now`; it contains no
discord.js and no `Date.now()`/`Math.random()`. The Discord channel-view swap on apprehension is
done by the command layer (which has `makeVisibilityFns`/`buildMovementDeps`), driven by the
location ids `apprehend`/`killPlayer` returns. The native role add/remove lives only in
`wantedRole.ts`.

## Data model (SQLite)

```
wanted(
  user_id      TEXT PRIMARY KEY,   -- the wanted character (one active record per character)
  crime        TEXT NOT NULL,      -- 'theft' | 'accusation' (future: 'assault', ...)
  finable      INTEGER NOT NULL,   -- 1 = a fine can clear it; 0 = must expire/be apprehended
  fine         INTEGER NOT NULL,   -- credits owed to clear, snapshotted at crime time
  victim_id    TEXT,               -- nullable; theft has the victim, accusation has none
  wanted_until INTEGER NOT NULL,   -- ms; wanted ⟺ wanted_until > now
  since        INTEGER NOT NULL    -- ms the record was (re)applied
)

accusations(
  accuser_id   TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  at           INTEGER NOT NULL    -- ms; for the per-accuser anti-spam cooldown
)

config keys:
  wanted_role_id          -- the Discord role mirrored onto wanted members
  wanted_duration_ms      -- default 3600000 (1h)
  wanted_fine             -- default 100 (credits; snapshotted onto each new crime)
  wanted_restitution_pct  -- default 50 (percent of a paid fine routed to the victim)
```

All additive `CREATE TABLE IF NOT EXISTS`. The `wanted` row is the entire status — no parallel
state. `accusations` is a thin append-only log read only for the cooldown (kept separate from
`theft_log`, which is the theft seam).

## Wanted lifecycle (`world/law.ts`, pure)

- **`isWanted(db, userId, now): boolean`** — a `wanted` row exists with `wanted_until > now`.
  Expired rows read as not-wanted (lazily); they're physically removed by the sweep.
- **`getWantedStatus(db, userId, now): WantedRow | undefined`** — the active record, or undefined
  if none/expired.
- **`markWanted(db, { userId, crime, finable, fine, victimId }, now): void`** — `upsertWanted`
  with `wanted_until = now + getWantedDurationMs(db)`, `since = now`, `fine` snapshotted (for the
  default theft path, `fine = getWantedFine(db)`). Overwrites any existing record (latest crime
  wins, timer resets). Pure DB; the *role* mirror is applied by the command/caller after success.
- **`clearWanted(db, userId): void`** — `deleteWanted`. Used by apprehension, fine payment, GM
  clear, and (physically) the sweep.

## Triggers

- **Auto (caught theft):** in `world/trading.ts`, when a steal attempt resolves `caught=1` (right
  where `insertTheftAttempt` records it), also call
  `markWanted(db, { userId: thiefId, crime: 'theft', finable: 1, fine: getWantedFine(db),
  victimId }, now)`. Reuses the existing `rng`/`now` already threaded through the steal path. The
  command layer then applies the Discord role to the thief.
- **Player accusation (`accuse`):**
  - **`accuse(db, accuserId, targetId, now): { ok, reason? }`** — validate: accuser and target
    are distinct, both `active`, **co-located** (same `current_location_id`, neither mid-transit);
    accuser is **off cooldown** (`now - lastAccusedAt(accuser) ≥ ACCUSE_COOLDOWN_MS`, a module
    constant, e.g. 5 min). On success: `recordAccusation(accuser, target, now)` and
    `markWanted(db, { userId: targetId, crime: 'accusation', finable: 1, fine:
    getWantedFine(db), victimId: null }, now)`. Rejects (mutating nothing) otherwise.
  - Anti-griefing: co-location + cooldown; the resulting crime is finable and short. (Accusation
    fines route entirely to the sink — no victim — so false-flagging earns the accuser nothing.)

## Apprehension (`world/law.ts` + `/apprehend`)

- **`apprehend(db, apprehenderId, targetId, now): { ok, reason?, killResult? }`** —
  validate: apprehender and target distinct, both `active`; target **isWanted**; both
  **co-located** (target not mid-transit). On success, in one `db.transaction`: call
  `killPlayer(db, targetId, now)` (4A-1 — corpse at the death spot, respawn at
  `respawn_location_id`), then `clearWanted(db, targetId)`. Returns the `killPlayer` result
  (`corpseId`, `fromLocationId`, `respawnLocationId`) so the command swaps the dead character's
  channel views. **The apprehender is not flagged** — apprehending a wanted character is lawful.
  - If `killPlayer` rejects (target mid-transit, no respawn configured), `apprehend` returns that
    reason and changes nothing (a fugitive who charters away mid-flight can't be apprehended —
    consistent with "you die where you stand").
- **`/apprehend player:<user>`** — re-validates co-location + wanted server-side; on success posts
  a **public** notice in the death location and swaps the victim's views (revoke `fromLocationId`,
  grant `respawnLocationId`) via `buildMovementDeps`, mirroring the 4A-2 encounter-death flow.
  Other outcomes are ephemeral.

## Paying a fine (`world/law.ts` + `/payfine`)

- **`payFine(db, userId, now): { ok, reason?, paidVictim?, paidSink? }`** — validate: the player
  has an active wanted record that is **`finable`**; their 3E balance ≥ `fine`. In one
  `db.transaction`: debit `fine` from the offender's balance; if `victim_id` is set, credit
  `victimCut = round(fine × wanted_restitution_pct / 100)` to the victim's balance and let the
  remainder (`fine − victimCut`) vanish (sink); if there is **no victim** (accusation), the whole
  fine vanishes (sink); then `clearWanted`. Returns the split for the reply. Rejects (mutating
  nothing) when not wanted, not finable, or insufficient balance.
- **`/payfine`** — ephemeral; shows the offender their crime + fine, pays it, confirms the split,
  and the command strips the Discord role.

## Restrictions (enforcement at existing call sites)

- **Can't board scheduled flights.** The 2D boarding gate (`canBoardTransit`, consumed by
  `/board`) additionally rejects when `isWanted(db, userId, now)` with a clear reason
  ("You're wanted — you can't board public transit."). **`/charter` is NOT gated** — a wanted
  character may flee on their **own** ship.
- **Shops refuse service.** The 3E `/buy` and `/sell` paths reject when `isWanted` ("Merchants
  won't deal with a wanted criminal."). Applies to both buying and selling.

These gates call `isWanted` (pure, lazy) — no extra timers, restart-safe by construction.

## Native Discord role mirror (`src/discord/wantedRole.ts`)

The first member-role management in the bot. Requires the bot to have **Manage Roles** and the
configured wanted role positioned **below** the bot's highest role.

- **`addWantedRole(member, roleId)` / `removeWantedRole(member, roleId)`** — best-effort
  `member.roles.add/remove`, each wrapped in `.catch` with a `console.warn` (a missing permission
  or stale member must not crash a command).
- **`reconcileWantedRoles(client, db, now)`** — on startup: for every member holding the wanted
  role, if not `isWanted` → remove it; for every DB-wanted user, ensure the role present. Brings
  Discord back in line with the DB after any downtime.
- **`sweepExpiredWantedRoles(client, db, now)`** — registered on an interval in `index.ts`
  (e.g. every 60s): physically `deleteWanted` rows with `wanted_until ≤ now` and strip the role
  from those members. This is the *only* mechanism the visual role needs to expire — all
  game mechanics already read wanted lazily via `isWanted`.

Role application on a *new* crime happens in the command layer right after the pure call:
`/accuse` and the steal command add the role to the target/thief; `/payfine` and `/apprehend`
remove it; `/gm player set-wanted|clear-wanted` add/remove accordingly. The sweep + reconcile are
the safety net, not the primary path.

## GM tooling

- **`/gm config wanted-role role:<role>`** — set `wanted_role_id`.
- **`/gm config wanted-duration ms:<int>`** — set `wanted_duration_ms`.
- **`/gm config wanted-fine credits:<int>`** — set `wanted_fine`.
- **`/gm config restitution-pct pct:<int 0-100>`** — set `wanted_restitution_pct`.
- **`/gm player set-wanted player:<user> [crime] [finable] [fine]`** — `markWanted` (defaults:
  crime `'gm'`, finable 1, fine `wanted_fine`) + apply role.
- **`/gm player clear-wanted player:<user>`** — `clearWanted` + remove role.

All `isGm`-gated. Placed under the **existing** `/gm config` and `/gm player` groups so `/gm`
gains **no new top-level option** (it sits at 22 of Discord's 25-option cap after 4A-2).

## Seams (designed-for, not wired here)

- **Severe crimes (assault/murder):** a future `/attack` (or PvP `killPlayer`) marks the attacker
  wanted with `finable = 0` — the fine path already refuses non-finable records, and apprehension/
  expiry still apply.
- **Passenger charter:** a wanted fugitive can currently flee only on their own ship; a future
  passenger-charter feature lets an ally carry them (and could itself be a crime).
- **Bounties:** the `wanted` record + `fine` are the hook for a future reward-for-apprehension pool.
- **Witness corroboration:** the `accusations` log is the seam for requiring multiple accusers or
  evidence before a flag sticks.
- **Wanted-driven content:** encounters/NPCs could later read `isWanted` (e.g. patrols that hunt
  the wanted).

## Error handling & reliability

- `apprehend` (kill + clear) and `payFine` (debit + restitution + clear) each run in one
  `db.transaction`, so neither can half-apply (a corpse without the wanted cleared; a debit
  without the clear).
- All validation precedes mutation; component/argument values (target id, co-location, wanted
  state, balance) are re-validated server-side in every command, so forged or stale interactions
  fail cleanly.
- No per-player timers. Mechanics read wanted lazily via `isWanted`; only the **visual** Discord
  role relies on `reconcileWantedRoles` (startup) + `sweepExpiredWantedRoles` (interval), both
  idempotent and best-effort. A crash mid-status leaves the DB correct; reconcile repairs the role.
- Role add/remove failures (permissions, deleted role/member) are caught and logged, never fatal.
- Death-with-no-respawn and mid-transit targets are rejected by `killPlayer` and surfaced by
  `apprehend` unchanged — apprehension simply fails.

## Testing

Unit (in-memory SQLite, injected `now`):

- **`wanted` repo** round-trip: `upsertWanted` overwrites by `user_id`; `getWanted`; `listWanted`;
  `deleteWanted`; `accusations` `recordAccusation`/`lastAccusedAt`.
- **`isWanted`/`getWantedStatus`:** true only while `wanted_until > now`; expired reads as
  not-wanted without deletion.
- **`markWanted`:** sets `wanted_until = now + duration`, snapshots `fine`, overwrites a prior
  record (latest crime wins, timer resets).
- **`accuse`:** marks a co-located target wanted for `'accusation'` with no victim; rejects
  self-accusation, non-co-located/mid-transit targets, inactive players, and an accuser still on
  cooldown — each mutating nothing.
- **`apprehend`:** co-located + wanted target → creates a corpse with the target's full inventory
  (via `killPlayer`), relocates the target to respawn, clears the wanted record, and **leaves the
  apprehender unflagged**; returns the kill ids. Rejects a non-wanted target, a non-co-located
  apprehender, and a mid-transit/no-respawn target (mutating nothing).
- **`payFine`:** finable record + sufficient balance → debits `fine`, credits
  `round(fine × pct/100)` to the victim and sinks the rest; **no-victim** (accusation) sinks the
  whole fine; clears the record. Rejects when not wanted, `finable = 0`, or balance < `fine`
  (mutating nothing). Asserts the split arithmetic for a representative `pct`.
- **Theft auto-mark:** a caught steal marks the thief wanted with `crime='theft'` and the correct
  `victim_id`; an *uncaught* steal does **not**.
- **Restriction gates:** `canBoardTransit`/board rejects a wanted player while `/charter` does
  not; `/buy` and `/sell` reject a wanted player. (Tested at the pure gate where one exists.)

`wantedRole.ts`, `index.ts` wiring (reconcile + interval sweep), and the five command adapters
(`/wanted`, `/accuse`, `/apprehend`, `/payfine`, `/gm` subcommands) are thin Discord adapters,
verified manually — but the role **sweep/reconcile decision logic** (which users to add/remove
given DB state + `now`) is factored so it can be unit-tested without a live client where practical.

## Decisions (settled)

- **Wanted = a DB row with `wanted_until > now`** (lazy expiry, no per-player timers); a native
  Discord role mirrors it for click-to-inspect, reconciled on startup + swept on an interval.
- **Two triggers:** auto on caught theft (3C seam) + player `/accuse` (co-located, cooldown-gated).
- **Three consequences:** visible status, restrictions (no scheduled boarding; shops refuse), and
  **lawful apprehension by any co-located player** via `killPlayer` (apprehender not flagged).
- **Three exits:** expiry, apprehension (clears on death), and **fine** for finable crimes — the
  fine **splits** `restitution_pct` to the victim and the rest to a sink; no-victim crimes sink
  the whole fine.
- **Charter is exempt** from the boarding restriction — a wanted character flees on their own ship.
- One active wanted record per character; latest crime overwrites and resets the timer.
- `finable = 0` is the **seam** for future severe crimes (assault/murder); no PvP `/attack` ships
  here — `/apprehend` only targets already-wanted characters and is lawful.
- This is the final Phase 4 slice; it consumes the 3C `theft_log` seam and the 4A-1 death
  foundation, and it introduces member-role management for the first time.
