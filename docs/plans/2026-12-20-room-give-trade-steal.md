# `/give`, `/trade` and `/steal` follow the room (2026-12-20)

**Ask:** "make /give, /trade and /steal follow the room too". This follows
`2026-12-20-room-sub-location.md`. Until now these three reached anyone at the
place, in any area.

## Design

- **One rule, in the world layer.** `sharedLocation` (`src/world/trading.ts`)
  now also requires `sameArea`: both in the same private room, or both out in
  the main area. `giveOne`, `executeTrade`, `stealItem` and `attemptSteal` all
  use it, so the commands, `/do` and the re-check after each wait follow the
  same rule.
  - **A refused steal** (cross-area) happens before the cooldown, the theft log
    and `markWanted`, so it records nothing.
  - **Waits:** a trade whose target steps in or out during the 2-minute
    question fails. So does a give or steal whose target moves during the
    item pick.
- **Where the actor is** comes from the command itself. The router's
  `noteWhereActed` runs first, so typing `/give` in a room's thread puts you in
  the room, and typing it in the place's channel takes you out.
- **A room's thread you can't be in:** the three commands refuse it, as `/look`
  does (`notInRoomReason` → "<reason> Nothing was done."). This matters most
  for `/trade`, whose question posts where the command was typed.
- **Wording:** one neutral refusal, "They aren't here with you.", whether the
  target is at another place or in another area. It never says a room.
  - It replaces "You must both be at the same location." (and `/trade`'s
    "…active and at the same location.").
  - `stealItem`'s "They slipped away before you could." stays.
- **Command descriptions:** "someone at your location" becomes "someone here
  with you". Discord re-registers them on the next start.
- **`/do`:** unchanged. Its own checks (`PERSON_ACTIONS`, `parted`) run first
  and name the person. They also catch both people stepping out together, which
  the rule can't see. Nothing the AI reads changes, so no paid check.

**Unchanged, on purpose:**
- `/accuse`, `/apprehend` and `/room key` stay place-wide.
- A caught thief's announcement still posts in the place's channel, like `/do`
  and the other law posts.
- Discord's user picker for these commands lists every member, and the bot
  can't filter it. The rule is applied when the command runs.

## Tasks

1. Tests (`src/world/tradingArea.test.ts`): each rule for room → main area,
   room → another room, the same room, and both in the main area. A refused
   steal records no attempt and no wanted.
2. Command tests (`src/commands/giveTradeSteal.test.ts`):
   - the thread refusal;
   - a trade whose target steps out during the question;
   - a give and a steal whose target moves during the pick;
   - the new wording.
3. `sharedLocation` + `sameArea`; the new wording; the command guards and
   descriptions.
4. Docs: the user guide, both unified docs and `tests.md` §36 (which said these
   reach across areas), plus the earlier plan's "Left as decided" note.
5. Independent review, breakage checks, then all checks.
