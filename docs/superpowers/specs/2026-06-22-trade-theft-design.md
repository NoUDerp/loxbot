# loxbot — Phase 3C: Transfer, Trade & Theft

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 1 (players, locations, co-location, pure-core/injected-adapter +
repository patterns), Phase 3A (the unified holder model, the `moveStack`/
`moveInstanceBetween` primitives, `holderContents`, the unique-item `history` log).

## Overview

Three player-to-player item operations that give the world stakes: **give** (one-way
gift), **trade** (propose/accept barter — item-for-item; currency arrives in 3E), and
**steal** (contested theft). All three require the two players to be **co-located** (same
`current_location_id`, both `state='active'`) and reuse the Phase 3A holder model — the
private `moveStack`/`moveInstanceBetween` primitives are promoted to general holder↔holder
moves so items can flow between two **player** holders, stamping new `given`/`traded`/
`stolen` provenance events on unique instances. New logic lives in a pure `world/trading.ts`
(no discord.js; `rng`/`now` injected); commands are thin adapters using the established
select-menu / collector / modal / button patterns.

## Goals

- `/give` — instant one-way transfer of one item to a co-located player.
- `/trade` — propose/accept barter with an **atomic** swap that re-validates both sides.
- `/steal` — chance-based theft with a catch risk: success reveals the victim's inventory
  and lets the thief pick (silent); failure is caught (public) and recorded as a Phase 4
  "wanted" seam.
- Reuse the 3A move primitive + history log; no duplication of move logic.
- Deterministic, unit-testable cores (`now` and `rng` injected).

## Non-goals (this slice)

Currency / shops / buying / selling for money (3E). Live "trade window" escrow (we use
propose/accept). Remote (non-co-located) transfers. Multi-item trade bundles in the UI
(the pure `executeTrade` supports item lists; the MVP UI populates one item per side).
The Phase 4 law/policing system itself (we only record the `theft_log` seam). Skill/
weather modifiers on steal chance (flat GM-tunable base rate; seam for later).

## Architecture

Repositories + a pure module + thin command adapters, matching every prior slice.

- **`src/world/inventory.ts`** (modify) — export the existing `moveStack(db, from, to,
  itemId, qty)` and `moveInstanceBetween(db, instanceId, from, to, event, now)` primitives
  (no behavior change; `dropStack`/`pickUpStack`/`dropInstance`/`pickUpInstance` keep
  wrapping them).
- **`src/db/repositories/theftLog.ts`** (new) — `insertTheftAttempt`, `lastStealAt`,
  `listRecentCaught` (the Phase 4 seam).
- **`src/world/trading.ts`** (new, pure) — `giveOne`, `executeTrade`, `attemptSteal`,
  `stealItem`. Reuses the move primitives, `holderContents`, `appendHistory`; no discord.js;
  `rng`/`now` injected.
- **`src/db/repositories/config.ts`** (modify) — typed accessors for `steal_chance` and
  `steal_cooldown_seconds`.
- **`src/commands/give.ts`**, **`trade.ts`**, **`steal.ts`** (new) — thin adapters
  (ephemeral, except the public "caught" message).
- **`src/commands/gm.ts`** (modify) — `/gm steal chance|cooldown`.

Pure `world/trading.ts` is unit-tested against in-memory SQLite with injected `now`/`rng`;
it contains no discord.js, no `Date.now()`/`Math.random()`.

## Data model (SQLite)

```
theft_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thief_id TEXT NOT NULL,
  victim_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  caught INTEGER NOT NULL,        -- 0 = succeeded, 1 = caught
  at INTEGER NOT NULL             -- ms
)

config keys:
  steal_chance            -- 0..1 base success probability (default 0.5)
  steal_cooldown_seconds  -- per-thief cooldown between attempts (default 300)
```

Additive `CREATE TABLE IF NOT EXISTS` in `applySchema`. No other tables: trade proposals
are short-lived and live in the command's component collector (in-memory), like `/move`
and `/board` — a restart simply abandons an unconfirmed proposal because nothing moves
until Accept.

A shared shape used by the pure core:
```
TradeItem = { kind: 'stack'; itemId: string; qty: number }
          | { kind: 'instance'; instanceId: number }
```

## Give (`world/trading.ts` + `/give`)

- **`giveOne(db, fromUserId, toUserId, ref: TradeItem, now): { ok, reason? }`** — validates
  both players exist, are active, and share a `current_location_id` (and are not the same
  user); then moves the referenced item from giver to recipient (`moveStack` qty for a
  `stack`, `moveInstanceBetween` with event `given` for an `instance`). Rejects if the giver
  doesn't hold it.
- **`/give @user`** — ephemeral; select one of your items (`holderContents`), then `giveOne`
  it to the co-located user. Reports success/reason. (No recipient consent — an instant gift.)

## Trade (`world/trading.ts` + `/trade`)

- **`executeTrade(db, proposerId, targetId, give: TradeItem[], want: TradeItem[], now):
  { ok, reason? }`** — re-validates both players are active and co-located, the proposer
  holds every `give` item and the target holds every `want` item, then performs the swap
  inside one `db.transaction` (all `give` → target, all `want` → proposer), stamping
  `traded` history on any unique instances. On any validation failure it returns
  `{ ok: false, reason }` and moves nothing (atomic).
- **`/trade @target`** — guided ephemeral builder: pick your offered item from your inventory
  + enter its quantity (modal); pick the requested item from the **catalog** (`item_defs`) +
  quantity (you name what you want — no inventory reveal). Posts a proposal message pinging
  the target with **Accept / Decline** buttons (collector filtered to the target). On Accept,
  `executeTrade` runs (re-validating both sides at that moment); on Decline or timeout the
  proposal is dropped. The MVP populates one `give` and one `want`; the pure core already
  accepts lists for future bundles.

## Steal (`world/trading.ts` + `/steal`)

Two-phase, with `rng`/`now` injected:

- **`attemptSteal(db, thiefId, victimId, now, rng): StealOutcome`** where
  `StealOutcome = { ok: false; reason } | { outcome: 'empty' } | { outcome: 'caught' } |
  { outcome: 'success' }`:
  1. Validate: both active, co-located, `thiefId !== victimId`; reject if the thief is on
     cooldown (`now - lastStealAt(db, thiefId) < steal_cooldown_seconds*1000`).
  2. If the victim's `holderContents` is empty → `{ outcome: 'empty' }` (no roll, no log, no
     cooldown consumed).
  3. Otherwise roll `rng()` (`[0,1)`) against `steal_chance`; **insert a `theft_log` row**
     (which sets the cooldown) with `caught = rng-failed ? 1 : 0`; return `success` or
     `caught`.
- **`stealItem(db, thiefId, victimId, ref: TradeItem, now): { ok, reason? }`** — called only
  after a `success` outcome when the thief picks: re-validates the victim still holds `ref`
  and is still co-located, then moves it victim→thief (`moveInstanceBetween` event `stolen`
  for instances). A victim who moved or dropped it → the grab fizzles with a reason.
- **`/steal @victim`** — ephemeral to the thief. On `attemptSteal`:
  - `success` → reveal the victim's `holderContents` in an ephemeral select; the chosen item
    is taken via `stealItem` **silently** (the victim is NOT notified).
  - `caught` → post a **public** message in the location channel ("⚠️ `<thief>` is caught
    trying to rob `<victim>`!") so co-located players witness it; nothing is taken.
  - `empty` → ephemeral "they have nothing worth taking".
  - `{ ok:false }` → ephemeral reason (cooldown / not co-located / self).

## Seams (designed-for, not wired here)

- `theft_log` rows with `caught=1` are the **Phase 4 "wanted"** seam (the law system reads
  recent caught thefts to apply the temporary wanted role). Nothing law-related is wired here.
- `steal_chance` is a flat base rate; future skills/weather can modify it (seam — not wired).
- `executeTrade`/`giveOne` move lists of items, so future multi-item bundles and the **3E
  market** (currency-for-item) reuse the same atomic-swap core.
- The unique-item `history` log gains `given`/`traded`/`stolen` events — the provenance the
  "rare prize with a past" vision depends on.
- The players' existing `charge` field stays **imprisonment-only**; theft uses the separate
  `theft_log`.

## Error handling & reliability

- All transfer logic is synchronous and pure; failures surface via the existing command
  try/catch + `errorReporter`. The trade swap and any two-row move run inside `db.transaction`
  so a partial transfer can't duplicate or lose an item.
- No new timers; nothing to reconcile on restart. In-flight trade proposals (collector state)
  are abandoned on restart with no item movement (nothing moved pre-Accept).
- Re-validation at execution time defeats forged component values and stale state: `/trade`
  Accept re-checks both inventories; `/steal` pick re-checks the victim still holds the item
  and is still present; component values are never trusted as authorization.
- Steal cooldown is enforced in `attemptSteal` (server-side), not in the UI.

## Testing

- Unit (in-memory SQLite, injected `now`/`rng`):
  - `giveOne`: moves a stack unit and a unique instance giver→recipient with `given` history;
    rejects when not co-located, not active, same user, or item not held.
  - `executeTrade`: atomic swap of give↔want (stacks and instances), `traded` history;
    rejects + **moves nothing** when a side lacks an item or players aren't co-located
    (assert both inventories unchanged on failure).
  - `attemptSteal`: validation paths (self, not co-located, inactive); empty victim →
    `empty` with no log/cooldown; deterministic `rng` below `steal_chance` → `success`,
    at/above → `caught`; both write a `theft_log` row; a second attempt within the cooldown
    window is rejected.
  - `stealItem`: moves the chosen item victim→thief with `stolen` history; re-validation
    fails (fizzles) when the victim no longer holds it or has moved.
  - `theftLog` repo: insert, `lastStealAt` (max `at` for a thief), `listRecentCaught`.
  - Config accessors for `steal_chance` / `steal_cooldown_seconds` (defaults applied).
- `/give`, `/trade`, `/steal`, and the `/gm steal` subcommands are thin adapters, verified
  manually.

## Decisions (settled)

- **Steal model:** chance + catch risk (injected `rng`, GM-tunable `steal_chance`); caught
  attempts are public and recorded as the Phase 4 wanted seam.
- **Steal target:** peek-then-pick — a successful roll reveals the victim's inventory and the
  thief chooses; a failed roll never peeks.
- **Trade model:** propose/accept barter (no live escrow), atomic swap re-validated at Accept.
- **Scope:** give + trade + steal as one cohesive slice; currency/shops are 3E. All three are
  co-located, reuse the 3A move primitive + history, and the contested path injects `rng`.
