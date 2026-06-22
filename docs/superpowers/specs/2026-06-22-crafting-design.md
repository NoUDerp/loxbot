# loxbot — Phase 3D: Crafting

**Date:** 2026-06-22
**Status:** Approved design, pending user spec review → implementation plan
**Builds on:** Phase 3A (`item_defs`, `giveItem`/`takeItem`, the unique-item history log),
Phase 3B (the biome-gating pattern), Phase 1 (players, locations, biome, the
pure-core/injected-adapter + repository patterns).

## Overview

GM-defined **recipes** turn input items into output items. A recipe lists one or more
**inputs** (item + quantity) and one or more **outputs** (item + quantity), and may
optionally require a **biome** (reusing the mining pattern) so special crafts are tied to a
place. `/craft` consumes the inputs and produces the outputs **atomically and instantly**
(no rng — it always succeeds when you hold the inputs and are in a valid place). Crafted
materials feed the economy (3E) and future equipment; mining (3B) supplies the raw inputs.

## Goals

- A GM-authored recipe catalog: multi-input → multi-output, optional biome requirement.
- `/craft` — instant, atomic consume-inputs/produce-outputs; rejects (consuming nothing)
  when inputs are missing or the biome is wrong.
- Reuse 3A `takeItem`/`giveItem` (so fungible and unique outputs both work, with provenance
  history on unique instances); no reimplementation of item movement.
- Deterministic, unit-testable core (`now` injected; no randomness).

## Non-goals (this slice)

Currency / buying recipes (3E). Timed crafting (instant only; a `craft_seconds` field is a
future seam). Learned/known-per-player recipes (all recipes are public — anyone with the
inputs and the right place can craft). Crafting skill levels, success chance, or output
quality tiers. Batch crafting (one craft per command invocation; repeatable). Salvage /
disassembly.

## Architecture

Repositories + a pure module + thin command adapters, matching every prior slice.

- **`src/db/repositories/recipes.ts`** (new) — the recipe shells (set/get/list/remove).
- **`src/db/repositories/recipeItems.ts`** (new) — a recipe's input/output lines.
- **`src/world/crafting.ts`** (new, pure) — `recipeValidHere`, `missingInputs`,
  `availableRecipes`, `craft`. Reuses `takeItem`/`giveItem`/`holderContents`; no discord.js;
  `now` injected.
- **`src/commands/craft.ts`** (new) — `/craft`.
- **`src/commands/gm.ts`** (modify) — `/gm recipe set|add-input|add-output|remove|list`.

Pure `world/crafting.ts` is unit-tested against in-memory SQLite with injected `now`; it
contains no discord.js and no `Date.now()`/`Math.random()`.

## Data model (SQLite)

```
recipes(
  id TEXT PRIMARY KEY,            -- short id, e.g. 'iron_sword'
  name TEXT NOT NULL,             -- display name
  required_biome TEXT             -- nullable; NULL = craftable anywhere
)

recipe_items(
  recipe_id TEXT NOT NULL,
  role TEXT NOT NULL,             -- 'input' | 'output'
  item_id TEXT NOT NULL,          -- references item_defs.id
  qty INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, role, item_id)
)
```

Additive `CREATE TABLE IF NOT EXISTS` in `applySchema`. A recipe is a `recipes` row plus
its `recipe_items` lines; the `(recipe_id, role, item_id)` PK means each item appears at
most once per role per recipe (re-adding the same item updates its quantity).

## Recipe operations (`world/crafting.ts`, pure)

- **`recipeValidHere(db, userId, recipe): boolean`** — the player is active and at a
  location (`current_location_id` non-null), and `recipe.required_biome` is `null` or equals
  the location's biome.
- **`missingInputs(db, userId, recipeId): { itemId: string; need: number; have: number }[]`**
  — for each input, compare the recipe quantity against the player's held quantity
  (fungible via the stack, unique via instance count); returns the shortfalls (empty array =
  affordable).
- **`availableRecipes(db, userId): RecipeRow[]`** — recipes valid at the player's current
  location (biome filter), for the `/craft` menu. (Affordability is shown per-recipe via
  `missingInputs`, not filtered out, so players can see what they're short.)
- **`craft(db, userId, recipeId, now): { ok: boolean; reason?: string }`**:
  1. Load the recipe; reject if it doesn't exist.
  2. `recipeValidHere` false → reject (`'You can't craft that here.'`).
  3. `missingInputs` non-empty → reject with a short summary (consuming nothing).
  4. Else inside one `db.transaction`: `takeItem` each input, then `giveItem` each output
     (unique outputs become instances with provenance history). Return `{ ok: true }`.

`takeItem`/`giveItem` are the existing 3A primitives; crafting never moves items by hand.

## Commands

- **`/craft`** — ephemeral. Lists recipes valid at the player's location (`availableRecipes`);
  empty → "Nothing can be crafted here." Each select option: label = recipe name, description
  = a short `inputs → outputs` summary with an affordability marker. On selection, `craft`
  runs and replies with success ("You craft <output>.") or the reason (e.g. "You're missing
  2× Iron Ore."). One craft per invocation. Uses the `/drop` collector pattern
  (`collector.stop('done')` first, ephemeral, timeout handling).
- **GM (all `isGm`-gated):**
  - `/gm recipe set id:<id> name:<name> [biome:<b>]` — create/update a recipe shell.
  - `/gm recipe add-input recipe:<id> item:<id> qty:<n>` / `add-output ...` — add/update a
    line; validates the `item` exists in `item_defs`.
  - `/gm recipe remove recipe:<id>` — delete the recipe and its lines.
  - `/gm recipe list` — list recipes (with their biome requirement).

## Seams (designed-for, not wired here)

- `required_biome` reuses the biome system; crafting at special locations is just a recipe
  field.
- Crafted outputs are priced by the **3E market** (`item_defs.value`) and consumed by future
  equipment/effects; `kind='fuel'` items can be crafted and feed the **3F charter**.
- A future `recipes.craft_seconds` turns crafting into a timed activity (the 3B session
  pattern); a known-recipes-per-player table adds recipe learning. Neither is wired now.
- Unique crafted items carry provenance history (created via `giveItem`), extending the
  3A/3C `given`/`traded`/`stolen` log.

## Error handling & reliability

- All crafting logic is synchronous and pure; failures surface via the existing command
  try/catch + `errorReporter`. The consume+produce step runs inside `db.transaction`, and
  inputs are validated BEFORE any `takeItem`, so a craft that can't complete consumes
  nothing.
- No new timers; nothing to reconcile on restart (recipes are static config, crafting is
  instant).
- `takeItem`/`giveItem` already guard non-positive quantities; a recipe line with a
  non-positive qty is rejected at GM-define time (qty must be positive).
- Component values (the chosen recipe id) are re-validated server-side in `craft`
  (recipe exists, biome valid, inputs held) — never trusted as authorization.

## Testing

- Unit (in-memory SQLite, injected `now`):
  - `recipes` + `recipeItems` repos: round-trip set/get/list/remove; re-adding an item line
    updates its qty (PK conflict).
  - `craft`: success consumes ALL inputs and produces ALL outputs (multi-input/multi-output,
    fungible AND a unique output asserting its provenance-history event); missing-input
    reject asserts **nothing was consumed** (inventory unchanged); biome-gate reject (recipe
    `required_biome` set, player elsewhere); not-at-a-location (in transit) reject; unknown
    recipe reject.
  - `recipeValidHere` (null biome anywhere; matching biome; mismatched biome; no location).
  - `missingInputs` (affordable → empty; partial → lists shortfalls; counts unique instances).
  - `availableRecipes` (filters to biome-valid recipes at the location).
- `/craft` and the `/gm recipe` subcommands are thin adapters, verified manually.

## Decisions (settled)

- **Location:** optional biome gate — recipes with no `required_biome` craft anywhere; gated
  ones only at a matching biome.
- **Timing:** instant, atomic consume→produce (no timed session this slice).
- **Recipes:** GM-authored, public (no per-player learning), multi-input → multi-output;
  deterministic success.
- **Reuse:** `takeItem`/`giveItem` do all item movement; unique outputs get provenance
  history. Currency/market is 3E.
