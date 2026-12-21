# How a harvest ends: full stacks and charters (2026-12-21)

**Ask:** "fix both bugs", found while fixing the refused move
(`2026-12-21-refused-move-mining.md`):

1. A haul that went over an item's stack limit was lost whole, while the player
   was told they had it (20 told, 0 received).
2. Chartering a ship didn't end a mining or gathering session: it ran on after
   take-off and paid out wherever the player was by then.

**Causes:**
1. `giveItem` takes all or nothing, and `settleAndDeposit`
   (`src/world/mining.ts`) ignored its answer.
2. `beginCharter` (`src/world/charter.ts`) never called `cancelSession`, as a
   move, a shuttle and `/gm player move` do.

**Changes:**
1. What fits goes into the pack (`roomFor`, `src/world/inventory.ts`); the rest
   is lost, and the player is told how many. As agreed with the user, whose
   go-ahead said "left behind"; "lost" is used, as nothing lands on the ground.
   - The public finish line: "finishes mining and collects 5 Ore, but can't
     carry the other 15." or "finishes mining, but can't carry any more Ore: 20
     lost."
   - The private replies to `/move`, `/charter` and `/do`, in one wording
     (`haulNote`).
   - A session that gathered nothing still says nothing, and nothing is claimed
     of an item a GM has deleted since.
2. `beginCharter` ends the session once nothing can refuse the flight, after
   the fuel is burned (gathered fuel then has the room it leaves) and before
   take-off. The reply says what was pocketed. A refused charter leaves the
   session running.

**Not changed:**
- Boarding a shuttle and `/gm player move` end a session without a word about
  the haul, as before. What fits is kept there too.
- Loot from a hunt or raid that goes over the stack limit is still discarded
  without telling the player.
- (Both of these are fixed in `2026-12-21-harvest-death-shuttle.md`.)
- **Dying doesn't end a session** (seen in a throwaway test): the character
  respawns elsewhere, the harvest goes on where they died, and its haul reaches
  them later. Whether it should be lost, left with the remains or kept is the
  user's call.
- From reading only: someone aboard a shuttle that hasn't left yet can start a
  new session at the starport, which then runs on after departure.

**Breakages:** ten tried on the first version. One was missed, `/do`'s move
reply without the haul, and got a test. Storing the haul before the fuel is
burned was tried as well, and caught. `/move`'s and `/charter`'s own replies
were then covered too (`src/commands/leaveHarvest.test.ts`).

**Test fixtures:** three (`depart`, fixed in the branch before this one,
`dripHooks` and `miningMood`) harvested an item they never defined, so they passed on the false count while nothing reached the
pack. They define it now; what they check is unchanged.
