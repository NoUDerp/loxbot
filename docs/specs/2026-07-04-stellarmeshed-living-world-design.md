# Stellarmeshed — Living World Design

**Status:** Approved design, pre-implementation
**Date:** 2026-07-04
**Scope:** A single large spec covering six subsystems, built in order. Each subsystem becomes one phase of the implementation plan.

---

## Vision

Stellarmeshed is a Discord server you *live in* as your character. The point is the texture of everyday life — moving through a real place, eating, drinking, playing, talking in-role, carrying things you can actually use. Combat and grinding (the MUD layer: monster pits and mines) are the *economic engine*, not the spine. No survival clocks: characters cannot starve or die of thirst. Instead, a mood layer rewards tending to your character's life.

Design pillars:

1. **One character per person, deeply worn.** Registration is a quick gate (rules + age consent), delivered through an orientation flow ending in an editable registry. Identity is one persistent character — renaming is still *the same character*, because history and back-reading break if a person swaps identities.
2. **Movement is the main game.** A real topology (not full adjacency) where geography constrains you and travel method is gated by place and wallet.
3. **Living, not surviving.** Mood, not hunger/thirst. Food, drink, and play tend it; neglect never kills.
4. **Items as culture.** Getting them is easy; using them constantly is the point. Give and steal are first-class.
5. **Species as drama seeds.** Fluff now, written to spark intrigue later.
6. **The MUD as the economic engine.** Doing things in the world earns money; passive income is minimized and exploit-resisted.
7. **The AI as fiction, not a visible admin cabal.** The bot speaks as an in-story AI; moderation is anonymous, not a visible council.

Most machinery already exists (registration, items, trade/theft, mining, economy, species, prison, law, transit). This spec **reshapes** movement and onboarding and **adds** mood, currency origin, AI identity, and rooms.

### Open items to resolve during implementation

- **Three in-story AI names.** The bot becomes one of them now; a second is reserved for the future MUD voice. Until provided, the spec uses placeholders `<AI-1>` (world voice, default `world_ai_name`) and `<AI-mud>` (reserved `mud_ai_name`).

---

## Build order (each = one plan phase)

1. Movement topology & gated travel
2. Orientation → registration → editable character
3. Mood system
4. Currency origin & Orass gambling
5. AI identity (rename now; anonymous watcher designed, deferred)
6. Threads-as-rooms with keys

---

## 1 · Movement topology & gated travel

### The change

Today, `graph.ts#getNeighbors` treats **all same-planet locations as mutually adjacent**, and `computeDuration` returns **0s** (instant) for a same-planet hop. This spec inverts that: within a planet, **reachability comes only from explicit edges** a GM draws. Chokepoints (bridge, elevator, trail) emerge naturally — a location that is the sole edge between two areas forces you to route back through it.

Interstellar travel is unchanged: starports and charter (`transit_routes`, `flights`) continue to handle off-world movement. This section governs intra-planet (and any explicitly-linked cross-planet) walking/driving only.

### Data model

Evolve the existing `routes` table from a same-planet-default-open / cross-planet-default-cut model into an **explicit edge** model:

```
edges (rename/repurpose of routes)
  a_id           TEXT   -- location id (canonical low-high ordered pair)
  b_id           TEXT
  methods        TEXT   -- comma set: 'walk' | 'walk,vehicle'
  walk_seconds   INTEGER
  vehicle_seconds INTEGER
  vehicle_fare   INTEGER          -- flat fare charged for a vehicle trip on this edge
  state          TEXT   DEFAULT 'open'   -- 'open' | 'cut' (GM soft-disable)
  PRIMARY KEY (a_id, b_id)
```

- Edges are **bidirectional**; store the canonical ordered pair (reuse `canonicalPair` in `src/lib/ids.ts`).
- `NULL` per-edge durations/fare fall back to config defaults.
- Migration: additive. Add the new columns to `routes` (or introduce `edges` and migrate rows). Existing `duration_override` maps to `walk_seconds`. **Behavior migration:** because same-planet auto-adjacency is being removed, existing worlds must have edges explicitly created; the reconcile pass logs planets whose locations have no edges (so a GM knows to link them).

### Graph logic

- `getNeighbors(from)` → only locations joined to `from` by an `open` edge. No same-planet auto-connect.
- `computeDuration(from, to, method)` → the edge's `walk_seconds` or `vehicle_seconds` (or config default), **plus** the existing weather delay. Blocked weather still blocks the hop entirely.
- `getReachable` still filters weather-blocked endpoints.

### Methods & pricing

- Launch methods: **walk** (slow, free, allowed on almost every edge) and **vehicle** (fast, costs a flat fare, only on edges whose `methods` include `vehicle`). Bikes are intentionally omitted.
- Vehicle fare is a **flat per-trip** charge: `edge.vehicle_fare ?? vehicle_fare_default`. Paid from balance on departure; the move is rejected if underfunded or if the edge disallows vehicles.

### Commands

- `/gm link add <a> <b> [methods] [walk] [vehicle] [fare]` — create/update an edge. `methods` default `walk`; `walk`/`vehicle`/`fare` default to config.
- `/gm link remove <a> <b>` — delete the edge.
- `/gm link list [planet]` — show edges (endpoints, methods, times, fare).
- `/move <dest> [method]` — `method` defaults to `walk`. `vehicle` validates the edge allows it and the player can pay; on success charges the fare and uses `vehicle_seconds`. Rejections: not adjacent, in transit, imprisoned (existing rule), method not allowed, insufficient funds.

### Config

| key | default |
|---|---|
| `walk_seconds_default` | 60 |
| `vehicle_seconds_default` | 10 |
| `vehicle_fare_default` | 25 |

(Retire/repoint the old `travel_seconds` default for same-planet; cross-planet timed hops keep using it or an edge value.)

### Preserved behavior

Departure/arrival announcements, the live "who is here" roster refresh, fog-of-war discovery on arrival, and in-transit ETA DMs all continue to work through the reshaped `startTransit`/`arriveInstantly`/`completeTransit` path (walk with `walk_seconds=0` on an edge still arrives instantly; otherwise it is a timed transit).

---

## 2 · Orientation → registration → editable character

### Flow

1. On `guildMemberAdd`, the bot greets the joiner in an `#orientation` channel and (idempotently) pins a **Begin Orientation** button.
2. The button opens an **ephemeral** step wizard, visible only to that player:
   - **Rules** — display + "I Agree" button.
   - **Age consent** — display + "I Confirm" button.
   - **Registry** — modal(s) collecting: **name**, **species** (from the `species` table), **pronouns / origin / demeanor** (multiple-choice traits), **freeform bio**, **portrait URL**.
3. On completion: create the player, **grant the 1000-credit starter**, set the member's **server nickname** to the character name, place them at spawn (or prison, per existing rules), and post the character sheet.

One character per Discord ID (existing constraint). Editing name/bio/traits/portrait later mutates the *same* character — never a new identity.

### Data model

Extend the character record (columns on `players`, or a `character_profiles(user_id PK, …)` side table):

```
bio           TEXT
pronouns      TEXT
origin        TEXT
demeanor      TEXT
portrait_url  TEXT
```

- Trait option sets (pronouns/origin/demeanor choices) are small config-backed lists so a GM can adjust them without code changes.
- **Species is locked after registration** (GM override via existing tooling).

### Commands & surfaces

- `/character` → sheet embed: portrait thumbnail, name, species, traits, bio, mood bars, balance, current location. Carries an **Edit** button → modal to change name / portrait / bio / traits (not species).
- Registration is button/modal-driven from `#orientation`; a fallback `/register`-style entry may remain for players who dismissed the popup.
- Nickname sync uses `GuildMember#setNickname` (requires Manage Nicknames — see permissions note).

### Permissions note

Nickname-setting requires the bot to have **Manage Nicknames** and to be higher in the role hierarchy than the target member. Document this in `readme.txt` alongside the existing minimal-permission set. The bot cannot rename the guild owner (Discord limitation) — fall back to sheet-only identity for the owner.

---

## 3 · Mood system

### Model

Four **sticky** bars per player, each `0–100`, moving only on actions/events (**no decay**):

```
happiness   energy   comfort   sociability
```

Shown directly on `/character` and, compactly, on the location roster.

### Data model

```
player_mood (user_id PK, happiness, energy, comfort, sociability)   -- or columns on players
consumable_effects (item_id PK, d_happiness, d_energy, d_comfort, d_sociability)
```

Defaults: new characters start mid-range (e.g. 50 each). Bars clamp to `[0,100]`.

### Effect at launch

A single derived **mood factor** multiplies **MUD/combat/gather outcomes only** — hunt/pillage effective success and yield, and mining haul. Suggested shape (tunable): `factor = clamp(0.85 … 1.15)` from a weighted blend of the bars (e.g. happiness + energy dominate). Influence on **player interactions and economy is displayed flavor only** for launch; leave a documented seam (`moodFactorFor(kind)`) so those levers can be wired later without rework.

### Inputs

- Item kinds `food` / `drink` carry per-bar deltas via `consumable_effects`. `/eat <item>` and `/drink <item>` consume one from inventory and apply the deltas.
- `/play <game>` raises mood (and, for Orass games, is the gambling entry point — see §4). `/play` costs a beat (e.g. a short cooldown) so it is a deliberate act, not spammable.
- GM seeding: `/gm item consumable <item> --happiness … --energy …` sets a food/drink's mood effect.

---

## 4 · Currency origin & Orass gambling

### Starter

Registration grants **1000 credits** (one-time, per character). Retunable via config `starter_balance` (default 1000).

### Where money is born

- **Selling MUD loot** (exists): mine/hunt/pillage → `/sell` at shops. The primary engine.
- **Player market/trade** (exists): redistributes, does not mint.
- **Orass gambling** (new): `/play coinflip <bet>` and `/play dice <bet>`, each with a ~5% **house edge**, playable in Orass locations (gated by a location/planet flag). A win lifts mood; the edge makes it a net sink over time.
- **Passive engagement drip** (new, exploit-resisted): a small credit grant for **genuine world actions** — e.g. first arrival at a location not visited in the last `drip_window`, or completing a mine/hunt session — **hard-capped per rolling window** and **never** tied to raw message/chat count. Config: `drip_amount` (default 5), `drip_cap_per_window` (default 50), `drip_window_seconds` (default 3600). Design goal: rewards playing, not idling or spamming.

### Data / config

```
gambling: reuse balance + rng; a house_edge config (default 0.05)
config: starter_balance (1000), house_edge (0.05),
        drip_amount, drip_cap_per_window, drip_window_seconds
location flag: is_orass / gambling_enabled (per-location boolean, GM-set)
```

Existing sinks (shops, vehicle fares, charter fuel, fines) absorb the new sources.

---

## 5 · AI identity (rename now; watcher deferred)

### Rename (this build)

- Config `world_ai_name` (default `<AI-1>`). A thin `voice(message)` helper wraps the bot's *system* announcements (arrivals, weather, flights, mood, etc.) so they read as that AI. All existing announce calls route through it.
- A reserved config `mud_ai_name` (`<AI-mud>`) and a `voice(message, {as})` seam so a second MUD-combat voice can be slotted in later with no rework. Only one voice is active at launch.

### Anonymous watcher (designed, deferred to 1.0)

A private, admin-only **mod-feed** channel the bot mirrors flagged events into (theft, apprehend, filed reports, rule hits) — so moderation happens with **no visible admin presence** in play channels and **no per-message surveillance**. Spec it now; do not build it this pass. Config `mod_feed_channel_id`; event hooks emit to it when set.

---

## 6 · Threads-as-rooms with keys (minimal but real)

### Data model

```
rooms      (thread_id PK, location_id, owner_id, locked)
room_keys  (thread_id, user_id, PRIMARY KEY (thread_id, user_id))
```

### Behavior

- `/room create <name>` — creates a **private thread inside the player's current location channel**, owned by the creator. Rooms are tied to place: you can only make or enter a room where your character physically is.
- `/room key @user` / `/room key remove @user` — access grants (permissions, not items); revocable.
- Access: **owner + key-holders** may enter. When the **owner leaves the location**, their rooms there **lock to new entrants** (present occupants stay and finish); the rooms **unlock when the owner returns**. This hooks into the movement leave/arrive path (on departure, lock owner's rooms at `fromId`; on arrival, unlock owner's rooms at `toId`).
- `/room disband` — owner tears the room down.
- Deferred: room descriptions, in-room item storage, renaming, ownership transfer.

---

## Cross-cutting

- **Species drama hook:** add a `description` field to the `species` table (fluff only, no mechanics). `/gm species add <name> [description]`, surfaced on `/character` and any species picker.
- **Preserved systems:** weather, map/discovery, presence roster, transit/starports, items/inventory, mining, crafting, economy/shops, trade/theft, prison, law/policing all remain; this spec integrates with them (mood → MUD outcomes; fares/gambling/drip → economy; rooms → movement leave/arrive).

## Config defaults (new keys, one table)

| key | default | system |
|---|---|---|
| `walk_seconds_default` | 60 | movement |
| `vehicle_seconds_default` | 10 | movement |
| `vehicle_fare_default` | 25 | movement |
| `starter_balance` | 1000 | economy |
| `house_edge` | 0.05 | gambling |
| `drip_amount` | 5 | economy |
| `drip_cap_per_window` | 50 | economy |
| `drip_window_seconds` | 3600 | economy |
| `world_ai_name` | `<AI-1>` | AI identity |
| `mud_ai_name` | `<AI-mud>` (reserved) | AI identity |
| `mod_feed_channel_id` | (unset; deferred) | moderation |

## Non-goals / deferred

- Bikes; vehicle/ship *ownership*; the active channel-watching moderation AI; the second MUD voice's content; room decoration/storage/transfer; mechanical mood effects beyond the MUD loop.

## Testing approach

Per-system, following the repo's pure-core + injected-deps + TDD convention:

- **Movement:** edge reachability (no auto-adjacency), per-method duration, vehicle fare charge/rejection, weather stacking, room lock/unlock hook on leave/arrive.
- **Onboarding:** wizard state transitions, starter grant, nickname sync (mocked), species lock on edit, profile edit.
- **Mood:** clamp, sticky (no decay over time), consumable deltas, `/play` lift, mood factor bounds, MUD-outcome integration.
- **Currency:** starter grant once, gambling house-edge expectation over many rng draws, drip cap enforcement within a window, drip ignores message count.
- **AI identity:** `voice()` wrapping; config-driven name.
- **Rooms:** create in current location only, key grant/revoke, owner-leave locks to newcomers while occupants remain, unlock on return, disband.
