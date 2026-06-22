# loxbot — Phase 4A-1: Death & Corpses

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3A (the unified holder model + `moveStack`/`moveInstanceBetween` move
primitives + `holderContents` + unique-item history), Phase 1 (players, locations, spawn
config, per-player channel visibility), Phase 2D (`startingPlacement`/spawn config pattern).

## Overview

A reusable death/corpse foundation. When a character dies, their whole inventory is moved
onto a **corpse** left at the spot they fell, and they respawn (empty) at a configured
respawn point. A corpse is just a new **holder type** — the existing Phase 3A item tables
already store its contents and the move primitives already move items to and from it — so
`/loot` recovers items from a corpse (your own if you trek back, or a rival's if you reach
it first). The corpse persists as the seam a future **resurrection** feature reads. This
slice ships the death + corpse + loot mechanics and a GM `/gm kill`; **Phase 4A-2
(Encounters)** is the first real caller of `killPlayer`, and Phase 4B (assault) can reuse it.

## Goals

- A `'corpse'` holder type so corpses store items in the existing `inventory_stacks` /
  `item_instances` tables (no parallel inventory system).
- `killPlayer(db, userId, now)` — atomically move the dying player's whole inventory onto a
  new corpse at their location and relocate them to a respawn point.
- `/loot` — recover items from corpses at your current location; empty corpses are removed.
- Respawn at a GM-configured `respawn_location_id` (a setback, **not** an imprisonment).
- Reuse the 3A move primitives for all item movement; corpses are the resurrection seam.

## Non-goals (this slice)

The encounter system itself (4A-2 — monsters/ruins/risk rolls call `killPlayer`). Resurrection
(corpses persist as the seam; no revive command). Corpse decay/expiry (corpses last until
looted empty; auto-decay is a later seam). Character HP/health bars. Partial-inventory drops
(death drops everything). Looting restrictions/PvP protection on corpses (any co-located
player may loot any corpse — emergent by design).

## Architecture

Repositories + a pure module + thin commands, matching every prior slice.

- **`src/types.ts`** (modify) — extend `Holder` to `{ type: 'player' | 'location' | 'corpse';
  id: string }`; add `CorpseRow`.
- **`src/db/repositories/corpses.ts`** (new) — `createCorpse`, `getCorpse`, `listCorpsesAt`,
  `deleteCorpse`.
- **`src/db/repositories/config.ts`** (modify) — `getRespawnLocationId` / `setRespawnLocationId`.
- **`src/world/death.ts`** (new, pure) — `killPlayer`, `corpseContents`, `lootItem`. Reuses
  `moveStack`/`moveInstanceBetween`/`holderContents`; no discord.js; `now` injected.
- **`src/commands/loot.ts`** (new) — `/loot`.
- **`src/commands/gm.ts`** (modify) — `/gm kill player:<user>`, `/gm config respawn
  location:<chan>` (or a `respawn` subcommand alongside the existing config ones).

Pure `world/death.ts` is unit-tested against in-memory SQLite with injected `now`; it
contains no discord.js and no `Date.now()`/`Math.random()`. The Discord channel-view swap on
death/respawn is done by the command layer (which already has `makeVisibilityFns`), driven by
the location ids `killPlayer` returns.

## Data model (SQLite)

```
corpses(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id TEXT NOT NULL,        -- where the character fell (corpse's location)
  owner_id TEXT NOT NULL,           -- the user who died
  died_at INTEGER NOT NULL          -- ms
)

config keys:
  respawn_location_id   (where the dead reappear; falls back to spawn_location_id)
```

A corpse's **contents** are not a new table: they live in the existing `inventory_stacks` /
`item_instances` rows with `holder_type = 'corpse'` and `holder_id = String(corpseId)`.
Additive `CREATE TABLE IF NOT EXISTS` for `corpses`.

## Death (`world/death.ts`, pure)

- **`killPlayer(db, userId, now): { ok: boolean; reason?: string; corpseId?: number;
  fromLocationId?: string; respawnLocationId?: string }`**:
  1. Player exists, is `active`, and has a `current_location_id` (you die where you stand;
     a player mid-transit has no location → reject `'cannot die mid-transit'`).
  2. Resolve `respawn = getRespawnLocationId(db) ?? getSpawnLocationId(db)`; if neither is
     set → reject `'no respawn point configured'` (nothing changes).
  3. In one `db.transaction`: `createCorpse(location_id = current, owner_id = userId, died_at
     = now)` → for every entry in `holderContents(player)`, move it to the corpse holder
     (`moveStack` for stacks, `moveInstanceBetween` with event `'died'` for instances) →
     `setPlayerLocation(db, userId, respawn)`.
  - Returns `{ ok: true, corpseId, fromLocationId: current, respawnLocationId: respawn }`.
    Death does **not** set `imprisoned`. The caller swaps channel views (revoke
    `fromLocationId`, grant `respawnLocationId`) and may announce.

## Looting (`world/death.ts` + `/loot`)

- **`corpseContents(db, corpseId)`** — `holderContents(db, { type: 'corpse', id:
  String(corpseId) })` (stacks + instances joined with item defs).
- **`lootItem(db, userId, corpseId, ref: TradeItem, now): { ok, reason? }`** — the player is
  active and at the corpse's `location_id`; move the referenced item corpse→player
  (`moveStack` / `moveInstanceBetween` event `'looted'`); if the corpse is then empty
  (`holderContents` has no stacks and no instances), `deleteCorpse`. Reuses the 3A primitives;
  re-validates the corpse still holds the item (so a forged/stale value just fails).
- **`/loot`** — ephemeral. Lists corpses at the player's current location (`listCorpsesAt`);
  none → "Nothing to loot here." Selecting a corpse shows its contents; selecting an item
  `lootItem`s one unit/instance to the player. Co-location and holdings are re-checked
  server-side. (Uses the `/drop`/`/pickup` select-collector pattern.)

## GM tooling

- **`/gm kill player:<user>`** — calls `killPlayer`; on success the command swaps the dead
  player's channel views (revoke death location, grant respawn) and replies. (Drives death
  for testing now; the real driver is 4A-2 encounters.)
- **`/gm config respawn location:<chan>`** — set `respawn_location_id`. (Fits the existing
  `/gm config` group, alongside `spawn`/`error-channel`/`gm-role`.)
All `isGm`-gated.

## Seams (designed-for, not wired here)

- **Resurrection:** a future `/resurrect` (or a rare item) reads a corpse, moves its contents
  back to the owner, relocates them, and deletes the corpse — the `corpses` row + corpse-held
  items are exactly that seam.
- **Encounters (4A-2):** the lethal failure path calls `killPlayer`; the loot-the-body loop is
  the emergent reward for a rival reaching the corpse first.
- **Assault (4B):** player-vs-player killing reuses `killPlayer` + corpses.
- **Corpse decay:** an expiry sweep (corpses older than N) is a later addition; corpses persist
  until looted empty now.
- Unique items gain `died` / `looted` history events, extending the 3A/3C provenance log.

## Error handling & reliability

- `killPlayer`'s corpse-create + inventory-move + relocate run in one `db.transaction`, so a
  death can't half-apply (items split between player and corpse, or a corpse with the player
  not relocated).
- No new timers; corpses are static DB rows (no decay this slice) — nothing to reconcile on
  restart.
- All validation precedes mutation; component values (corpse id, item ref) are re-validated in
  `lootItem`; `/loot` and `/gm kill` are gated/guarded like the other commands.
- Death with no respawn point configured is rejected cleanly (the GM must set
  `respawn_location_id` or a Phase 1 `spawn_location_id` before anything lethal runs).

## Testing

- Unit (in-memory SQLite, injected `now`):
  - `corpses` repo round-trip (create returns id; `listCorpsesAt`; delete).
  - corpse-as-holder: `giveItem`/`holderContents` work with `holder_type='corpse'` (sanity).
  - `killPlayer`: success creates a corpse at the player's location, moves **all** items
    (stacks AND a unique instance, asserting the instance now belongs to the corpse with a
    `died` history event) off the player, sets the player's location to the respawn point, and
    leaves `imprisoned` unchanged; returns the right ids. Rejects (mutating nothing) when no
    respawn configured and when the player has no current location (mid-transit). Falls back to
    `spawn_location_id` when `respawn_location_id` is unset.
  - `corpseContents` reflects the moved items.
  - `lootItem`: moves an item corpse→player with a `looted` event; deletes the corpse when the
    last item is looted; rejects when the looter isn't at the corpse's location or the corpse
    no longer holds the item.
- `/loot` and the `/gm kill` / `/gm config respawn` subcommands are thin adapters, verified
  manually.

## Decisions (settled)

- Death leaves a **corpse** (a new holder type) holding the dead character's full inventory;
  the owner respawns empty at a configured respawn point (not imprisoned).
- Corpses are lootable by **any** co-located player (`/loot`) — emergent "loot the body".
- Corpses **persist** until looted empty (resurrection + decay are seams).
- Reuse the 3A holder model + move primitives for all corpse item movement; `killPlayer` is
  pure DB and returns location ids for the command-layer view swap.
- This is a foundation slice; **4A-2 Encounters** is the first caller, and **4B assault** will
  reuse it.
