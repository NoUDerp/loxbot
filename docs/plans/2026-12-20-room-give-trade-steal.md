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

## Outcome (2026-12-20)

Built as planned.

**Breakage checks:** 14 of 14 caught.

**Independent review:** nothing serious. Fixed, each with a test that fails
when the fix is broken:
- **`/trade` before its question:** it checks again after the offer pick, so
  the question never pings someone who left the area.
- **`/trade` after the answer:** it fails if the actor stepped in or out during
  the question, even with the other ("you've moved since the offer."), as
  `/do`'s trade does.
- **Yourself, or no character:** `/trade` and `/steal` answer these first
  ("You can't trade with yourself.", "You must be at a location to steal."),
  where they now said "They aren't here with you."
- **Wording:** the docs say the refusal never *names* a room. Someone who sees
  a player listed at the place can still tell they aren't out in the main
  area, as with `/look` and `/do look around`.
- **New tests:** through the router (typing in the place's channel takes you
  out first), and a caught thief in a room is announced in the place's
  channel.

**Left:**
- A command typed in a channel that is neither the place's nor one of its
  rooms (say `#ooc`) leaves the actor's area as it was. A `/trade` there
  posts its question in that channel, as before rooms existed.
- `/drop` and `/pickup` still pass items through the ground, which is in the
  main area.
