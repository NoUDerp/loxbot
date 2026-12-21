# Carry weight and ship cargo: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, task by task. Steps use checkboxes.

**Goal:** one weight limit per character however an item reaches them, and a hold on each ship that is loaded and
unloaded at any starport.

**Architecture:** weight is added up from what is held, never stored as a total. `src/world/carry.ts` knows weights
and limits, and its one guard, `ifCarried`, wraps every hand-over: it runs it in a transaction and undoes it if
someone ends up over their limit and heavier than before. A ship's hold is a fourth kind of holder (`ship`, by the
ship's instance id), so the cargo follows the ship by itself.

**Tech stack:** TypeScript strict, ESM/NodeNext (`.js` imports), discord.js 14, better-sqlite3, Vitest.

**Spec:** `docs/specs/2026-12-21-carry-weight-cargo-design.md` (approved by the user, 2026-12-21).
**Execution:** native, then one fresh reviewer for the whole branch. The user asked for the plan and the build
together, so there's no stop between them.

## Global constraints

- Item weight: 0 to 100,000 kg, to 0.01 kg, **1 kg** if not set. Stored as whole grams. Ships weigh nothing.
- Limit: **200 kg + 2 kg per point of Energy**, both changeable per world. Hold: **10,000 kg** per ship type.
- Taking is allowed if you end up within the limit, or no heavier than before.
- Nothing is destroyed for weight: it stays put or lands on the ground.
- Nobody but the player sees their weight or limit. Trade failures are posted, so they carry names, never numbers.
- `/gm` stays under 8,000 characters (7,992 now), and no option is renamed.
- Tests make no paid calls and write nothing under `data/`. The paid `/do` check waits for the user's OK.
- The guide, both unified docs and `tests.md` change on this branch.

## Review focus

Not in the spec, most likely to bite first; each has its test in the task named.

1. A long `/inventory` or `/cargo view` passes Discord's 2,000 characters: cut with "…and N more", not an error (5).
2. What's on the ground, in the hold or in the pack changes while a question waits, or the player leaves the
   starport: checked again, nothing copied (3, 4).
3. `amount:` larger than there is: a plain refusal, nothing moves (3, 4).
4. A database from before this opens with its items at 1 kg and its ships at 10,000 kg (1).
5. Someone already over the limit: can still take weightless things, is told "room for 0 kg" otherwise (1).

## Files

| File | Its job |
|---|---|
| `src/world/carry.ts` (new) | Weights, limits, `ifCarried`, kg wording |
| `src/world/cargo.ts` (new) | Loading, unloading, whether the hold can be reached, item types that stop being ships |
| `src/lib/amountChoices.ts` (new) | "One / half / all" choices, for commands and `/do` |
| `src/commands/cargo.ts` (new) | `/cargo load`, `unload`, `view` |
| `inventory.ts`, `mining.ts`, `encounters.ts`, `trading.ts`, `market.ts`, `crafting.ts`, `death.ts`, `charter.ts`, `startOver.ts` in `src/world/` | Use them |
| `src/commands/{drop,pickup,loot,buy,gm}.ts`, `src/world/playerInfo.ts`, `src/events/interactionCreate.ts` | What players and GMs see |
| `src/ai/do/{scene,tools,execute,run,prompts,visible}.ts`, `src/lib/changeSummary.ts` | `/do` |

---

### Task 1: Weights and limits

**Files:** `src/db/schema.ts`, `src/db/repositories/{itemDefs,shipSpecs,config}.ts`, `src/types.ts`; create
`src/world/carry.ts`, `src/world/carry.test.ts`.

**Produces:**
```ts
// types.ts: ItemDefRow gains weight_g: number; ShipSpecRow gains hold_g: number; Holder.type gains 'ship'
defineItem(db, row: Omit<ItemDefRow, 'weight_g'> & { weight_g?: number })   // left out: kept, or 1000 for a new item
setShipSpec(db, row: Omit<ShipSpecRow, 'hold_g'> & { hold_g?: number })     // left out: kept, or 10_000_000
getCarryLimitKg(db): { base: number; perEnergy: number }; setCarryLimitKg(db, { base?, perEnergy? })
// carry.ts, all in grams
unitWeight(db, itemId): number            // 0 for a ship or an item type that no longer exists
weightOf(db, holder): number
carryLimit(db, userId): number
howManyFit(db, userId, itemId, want): number          // 0..want
kg(grams): string                                     // "12 kg", "0.05 kg", "1,240 kg"
tooHeavy(adds, room): string                          // "That's 50 kg, and you have room for 12 kg."
ifCarried<T extends { ok: boolean }>(db, userIds, act: () => T, refuse: (userId, adds, room) => T): T
```

- [ ] Failing tests in `carry.test.ts`:
  - a new character can carry 300 kg; Energy 0 → 200 kg, 100 → 400 kg; the world's own numbers are used
  - 300.00 of 300 kg fits, 0.01 more doesn't: thirty items of 0.1 kg weigh exactly 3 kg
  - `howManyFit` with 12 kg left and 5 kg items → 2; a weightless item → all, even when over the limit
  - a ship and a deleted item type weigh 0; unique items count
  - `ifCarried` undoes the hand-over and says why; lets someone over the limit swap 50 kg for 40 kg; checks each user
  - an old database (tables made without the new columns) gets 1,000 g and 10,000,000 g
  - redefining an item or a ship type without its weight or hold keeps the old one
- [ ] See them fail, implement, see them pass, run the full suite, commit.

### Task 2: What doesn't fit lies on the ground

**Files:** `src/world/{inventory,mining,encounters}.ts`, `src/discord/{harvestFlow,encounterFlow}.ts`,
`src/ai/do/execute.ts`, `src/lib/changeSummary.ts`; the per-item limit goes everywhere (`max_stack`, `roomFor`).

**Produces:** `HarvestResult { …, deposited, left }`; `Haul { harvested?, left? }`; `EncounterResult` won gains
`left: { itemId, qty }[]`; `summarize.fightWon/raidWon(actor, name, drops, left, max?)`; `giveItem` has no limit.

- [ ] Failing tests:
  - finish line: "finishes mining and collects 5 Ore. 15 more are left on the ground."; none fit: "finishes mining,
    but can't carry any more: 20 Ore are left on the ground."; the ground holds them
  - `haulNote`: " You stop harvesting and pocket 4. The other 6 are left on the ground."; none: " You stop
    harvesting. You can't carry the 6 you gathered, so they are left on the ground."
  - dying: what fits is on the corpse, the rest on the ground there
  - starting with a full pack, from `/mine` and `/do`: "Your pack is full, so what you gather will be left on the
    ground."
  - hunt loot: 3 of 5 taken, 2 on the ground, and the reply, the bold line and `/do`'s reply all say so
- [ ] Implement, full suite, commit.

### Task 3: Every hand-over checks weight, and `/drop`, `/pickup` and `/loot` take an amount

**Files:** `src/world/{inventory,death,trading,market,crafting}.ts`; `src/lib/amountChoices.ts`;
`src/commands/{drop,pickup,loot,buy}.ts`; `src/ai/do/execute.ts`.

**Produces:**
```ts
pickUpStack(...) / lootItem(...): { ok; reason?; qty?: number; left?: number }   // all there is asked for: as many as fit
amountChoices(have: number, fit?: number): { label: string; value: number }[]    // [] when there's nothing to ask
```

- [ ] Failing tests for the game functions:
  - `/pickup` and `/loot`: all 40 with room for 37 → 37 taken, 3 left; 39 of 40 → refused with both weights; a corpse
    with something left on it stays
  - giving: "Vael can't carry that.", and nothing moves; buying: refused, no credits or stock spent
  - crafting counts the inputs as gone; refused → inputs still there
  - a trade that leaves one side too heavy moves nothing and names them, no numbers; a lighter swap works over the limit
  - stealing: "it's too heavy to carry off."; the attempt is still counted
- [ ] Failing tests for the commands: `amount:` used as given; more than there is refused; asked privately, "Half (20)"
  and "All (40)", or "As many as you can carry (37)"; one item asks nothing; the stack shrank while asking → refused.
- [ ] Implement, full suite, commit.

### Task 4: The hold

**Files:** create `src/world/cargo.ts`, `cargo.test.ts`; `src/world/{inventory,charter,crafting,startOver}.ts`.

**Produces:**
```ts
type Moved = { name: string; qty: number };
cargoProblem(db, userId): string | null                 // not at a starport, travelling, imprisoned
moveCargo(db, userId, shipId, dir: 'load' | 'unload', what: TradeItem | 'everything'):
  { ok: boolean; reason?: string; moved: Moved[]; left: Moved[] }
emptyHold(db, shipId): void                             // inventory.ts: to whatever holds the ship
settleItemType(db, itemId): void                        // cargo.ts: empties holds of a type that isn't a ship any more
```

- [ ] Failing tests:
  - load and unload one stack, part of one, a unique item and everything; ships are never loaded
  - "everything" fills as far as it fits, in listing order, and names what's left; the totals before and after match
  - a full hold, a full pack and an amount larger than there is are refused
  - refused away from a starport, travelling, imprisoned, or with the ship no longer in the pack; works with one
    starport in the world, and while wanted
  - giving, stealing, dropping and dying with a ship take its cargo along
  - charter fuel: hold first, then pack; too little in both together → refused, neither touched
  - `takeItem` on a loaded ship hands its cargo to the holder, even over the limit, and takes an empty one first; a
    recipe can't use a loaded one
  - an item type that stops being a ship, or is removed, does the same wherever its ships are
  - starting over clears the holds, and no one else's
- [ ] Implement, full suite, commit.

### Task 5: `/cargo` and `/inventory`

**Files:** `src/commands/cargo.ts`, `src/world/playerInfo.ts`, `src/events/interactionCreate.ts`, their tests.

**Produces:** `/cargo load|unload item:<autocomplete> amount:`, `/cargo view`; `cargoText(db, userId)`,
`inventoryText` in the spec's form; both under 2,000 characters.

- [ ] Failing tests: the spec's inventory sketch line for line; an empty pack says what you can carry; 200 kinds of
  item → under 2,000 with "…and N more"; load with no options asks what (Everything first) then how many; with two
  ships asks which; replies say what moved and what didn't; view works away from a starport; no ship → "You do not own
  a ship."; the answer is checked again after the wait; autocomplete offers the pack for load, the holds for unload.
- [ ] Implement, full suite, commit.

### Task 6: GM options

**Files:** `src/commands/gm.ts`, `gm.test.ts`.

- [ ] Failing tests: `define` with `weight:` (2.5 → 2,500 g), no `max-stack`; a redefine keeps weight, kind and
  uniqueness that are left out; `carry-limit base: per-energy:` sets either or both; `give` over the limit works and
  says so; `spec` with `hold:`, and refuses an item that isn't unique; removing a ship type gives the cargo back; both
  lists show kg; still under 8,000 characters.
- [ ] Implement, shortening descriptions only, full suite, commit.

### Task 7: `/do`

**Files:** `src/ai/do/{scene,tools,execute,run,prompts,visible}.ts`, `src/lib/changeSummary.ts`, their tests.

**Produces:** `DoScene.cargo?: { ships: (SceneShip & { hold: SceneItem[] })[] }` (at a starport, outdoors, not
imprisoned), `DoScene.ownsShip`; action `{ kind: 'cargo'; dir; item: SceneItem | null; quantity: number; ship:
SceneShip | null; manner? }` (`item: null` is everything; no quantity given means all of it); check `cargo`.

- [ ] Failing tests: the tool is offered only at a starport with a ship, and prompts elsewhere are unchanged byte for
  byte; "everything" and an unnamed quantity; the ship is asked for when it isn't clear; the public line names one
  item, or "their whole pack", and never a list or a weight; the check answers privately and is offered only to ship
  owners; pick up and loot say what was left.
- [ ] Implement, full suite, commit. Then ask the user about the paid check.

### Task 8: Docs, breakages, review

- [ ] Guide, both unified docs, `tests.md`, README where it says "max stack".
- [ ] Break each rule on purpose and see a test fail; fix any that slip.
- [ ] A fresh reviewer for the whole branch; fix what's real.
- [ ] tsc, eslint, full suite, pre-push scans. Report, and ask before merging.
