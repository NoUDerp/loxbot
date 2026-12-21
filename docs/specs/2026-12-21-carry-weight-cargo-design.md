# Carry weight and ship cargo (design, 2026-12-21)

**Status:** waiting for the user's approval. Nothing is built.

## Why

The user asked for a high carry limit "with some easy way to transfer it to
ships you pilot", then: a total weight in kg rather than a limit per item, an
amount "reasonably alien" for a person, adjusted by a stat that already exists,
and items dropped on the ground that others can pick up. A ship's hold can be
reached **at any starport** (their choice).

So the limit should be generous but real: a miner hauls ore back to port, and a
ship is worth having for what it holds.

**Goals**
- One weight limit per character, the same however an item reaches them.
- Moving a whole load to a ship takes one command.
- What doesn't fit is never destroyed. It stays where it was or lies on the
  ground for anyone.

**Not part of this**
- Weight never slows travel, blocks a shuttle or costs fuel.
- No volume, no containers, no limit on the ground, remains or a shop.
- Ships aren't parked anywhere, and no one else can reach your hold.
- `/buy`, `/sell`, `/give` and `/steal` still move one at a time (`/do` can
  already buy, sell and give several).

**It fails if** a player loses items they already hold because of it, items can
be copied or vanish between a pack and a hold, or a limit can still be walked
around by using a different command.

## What's there now

- A per-item limit (`max_stack`, off by default). Mining, buying, crafting,
  hunting and `/gm item give` respect it; `/pickup`, `/give`, `/trade`,
  `/steal` and `/loot` don't.
- Mining over the limit loses the rest. Hunt and raid loot over it vanishes
  without a word.
- `/drop`, `/pickup` and `/loot` move one item at a time.
- A ship is a unique item in the owner's pack. `/charter` works from any
  starport, and its fuel comes from the pack.
- The live world has no items or ships defined, so nothing needs converting.
- `/gm` is 7,992 of the 8,000 characters Discord allows, with 24 of 25 groups.

## Approaches

**Where the hold can be reached**

| | Trades off |
|---|---|
| **Any starport (the user's pick)** | The haul back to port matters; no parking to track |
| Anywhere | Easiest, but a ship owner would never feel the limit |
| Only where the ship was left | Most realistic; needs parking, and can strand people |

**How weight is known**

| | Trades off |
|---|---|
| **Added up from what is held, each time (chosen)** | Can't drift from the truth; packs are small enough for it to cost nothing |
| A running total saved per character | Faster, but every path must update it, and one miss leaves it wrong for good |

## The rules

### Weight
- Every item has a weight in kg, set by a GM: 0 to 100,000, to 0.01 kg, **1 kg
  if not set**. Redefining an item keeps its weight, kind and uniqueness when
  they're left out (today a left-out kind or `unique` is reset, which would
  quietly turn a ship into a material). *(In review: it keeps the description,
  rarity and value too, as setting a weight would otherwise reset a price to 0.)*
- Ships and credits weigh nothing.
- The per-item limit goes: its GM option is removed and old values are ignored.

### The limit
- **200 kg + 2 kg per point of Energy.** That is 200 kg at 0, 300 kg for a new
  character (50) and 400 kg at 100. GMs can change both numbers for their world.
- **Taking something is allowed if** you end up within your limit, or no heavier
  than you were. The second part lets someone over the limit still trade a heavy
  thing for a lighter one.
- If your Energy falls, or a GM lowers the limit or raises a weight, you keep
  everything. You just can't take more until you're under it.

### Each way of getting an item

| Way | When it doesn't all fit |
|---|---|
| Mining, gathering | As many as fit; the rest lies on the ground there |
| Hunt or raid loot | The same, and the reply says what was left |
| `/pickup`, `/loot`, and both through `/do` | As many as fit if you ask for all, or for a number that is all there is; otherwise refused |
| Buying, crafting | Refused, and nothing is spent. Crafting counts the inputs as gone |
| Being given something | Refused; the giver is told "<name> can't carry that." No numbers |
| Trading | Each side is checked on what they give and get. If either can't carry it, nothing moves |
| Stealing | "Too heavy to carry off." The attempt still counts, as when it slips away |
| `/gm item give` | Always works; the GM is told if it puts them over |

- **Order for hunt loot:** each kind in turn, as listed, as many as fit.
- **A harvest that ends at death:** what they could have carried goes to the
  corpse, and the rest lies beside it.

### What players see
```
🎒 Inventory: 212 of 300 kg
• Iron Ore ×40 (common) · 200 kg
• Medkit ×6 (common) · 12 kg
• Scout (rare, unique) · hold 1,240 of 10,000 kg
```
- The finish line for mining: "finishes mining and collects 5 Iron Ore. 15 more
  are left on the ground." If none fit: "finishes mining, but can't carry any
  more: 20 Iron Ore are left on the ground."
- `/move` and `/charter`: "You stop harvesting and pocket 4. The other 6 are
  left on the ground."
- Starting to mine with a full pack says so first: "Your pack is full, so what
  you gather will be left on the ground."
- `/buy` and `/pickup` show each item's weight.
- A refusal gives the sum: "That's 50 kg, and you have room for 12 kg."
- Only you see your own weight and limit.

### The ground
- `/drop`, `/pickup` and `/loot` get an optional `amount:`. Without it, for more
  than one, they ask privately: one, half or all. For taking, "all" reads "As
  many as you can carry (37)" when not all fit.
- Anyone there can pick up what's dropped, as now. `/drop` itself stays quiet,
  as now; `/do` posts a line. `/pickup` and "look around" show what's there.

### Ships
- Each ship has its own hold: **10,000 kg**, or what a GM sets for that type.
  Lowering it removes nothing.
- **`/cargo`**, with private replies:
  - `load` and `unload` ask what to move, with **Everything** first; `item:` and
    `amount:` skip the questions. With two ships or more it asks which.
  - `view` lists each hold, from anywhere.
  - "Everything" moves as much as fits and says what didn't.
- **To move cargo** you must be at a starport with the ship in your pack, not
  travelling and not imprisoned. Being wanted doesn't matter, as for `/charter`.
  Unlike `/charter`, it works even if the world has only one starport.
- A ship can't be loaded into a ship.
- **`/charter` fuel** comes from that ship's hold first, then your pack.
- **The cargo stays with the ship** when it is given, traded, stolen, dropped or
  left on a corpse. Whoever holds the ship next has the cargo.
- **A ship that's removed:**
  - If a GM takes a ship, removes its item type or makes it something other than
    a ship, the cargo goes to whatever held the ship: the owner's pack (even
    over their limit), the ground or the corpse.
  - A recipe can't use a ship up until its hold is empty.
  - Starting over deletes the holds of your ships with everything else you carry.

### `/do`
- "Load my ore onto the ship", "stow everything", "take 10 fuel out of the hold"
  work at a starport when you have a ship there. Elsewhere they aren't offered,
  as with `/charter`, and not inside a private room.
- The line others see names what was moved, or for everything just "their whole
  pack": the list stays private.
- "What's in my hold?" answers privately, like "what am I carrying?".
- Hunting with `/do` says in its bold line what was left on the ground.

### For GMs
- `/gm item define` gets `weight:` and loses `max-stack:`.
- `/gm item carry-limit base: per-energy:` sets the two numbers.
- `/gm ship spec` gets `hold:`, and refuses an item that isn't unique: such a
  ship can't be flown or loaded today, and nothing says why.
- GMs have no way to look into a player's hold in this version.
- `/gm item list` and `/gm ship list` show weights and holds.
- To stay under Discord's 8,000 characters, some of `/gm`'s descriptions get
  shorter. No option is renamed.

## Constraints

- One transaction per move, with the check inside it, so two actions at once
  can't both use the last of the room or copy an item.
- Sums must be exact at the limit: 300.00 of 300 kg fits. Weights are stored as
  whole grams, never as fractions of a kg.
- Existing databases upgrade by themselves at startup, as earlier columns did.
- Tests never call the AI. Reading "load my ore" needs a small paid check, with
  the user's OK first.
- The user guide, both unified docs and `tests.md` change in the same branch.

## My calls, not the user's

The kg numbers, Energy as the stat, 1 kg as the default weight, a 10,000 kg
hold, leftovers on the ground, fuel from the hold first, who can be refused what,
where a removed ship's cargo goes, no GM view of a hold, and all wording above. Energy starts at 50 and seldom falls by itself, so
well-rested characters will sit near 400 kg.

## Left to the builder

Names of functions, tables and settings; how the questions are laid out; which
`/gm` descriptions to shorten; the order of work.
