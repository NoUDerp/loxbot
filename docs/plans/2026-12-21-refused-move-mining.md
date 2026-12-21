# A refused move no longer ends a harvest (2026-12-21)

**Ask:** "fix the mining bug": if you're mining and a ride is refused, your
session ended and the reply didn't say so. Found by the review of the change
summaries.

**Cause:** `departFor` (`src/world/depart.ts`) ended the session after its own
reachability check, then called `beginTransit`, which can still refuse: no
vehicle on that route, or no credits for the fare. The partial haul went into
the pack, but both callers (`/move`, `/do`) only mention it when the move
succeeds.

**Change:** `beginTransit` (`src/world/movement.ts`) ends the session itself,
after its last check and just before it charges the fare, and returns
`harvested`. Boarding a shuttle (`boardFlight`) already worked in that order.
A move that goes ahead does what it did before.

**Tests:** `src/world/depart.test.ts`: both refusals leave the session running
and the pack empty; a paid ride that takes time ends it and reports the haul.
Four deliberate breakages: ended before the checks, never ended, haul not
reported (instant), haul not reported (timed). The last was missed at first,
so it got the paid-ride test. The fixture never defined the item it harvests,
so "the pack is empty" could not fail; it does now.

**Found on the way, both fixed next** (`2026-12-21-harvest-endings.md`):
- Chartering a ship never ends a session, so it goes on after take-off.
- A haul that would go over an item's stack limit is lost whole, while the
  reply says it was pocketed (20 told, 0 received): `settleAndDeposit`
  (`src/world/mining.ts`) doesn't check whether `giveItem` worked.

## Also that day: the fare in a refused ride's story

`fix/do-fare-private` (merged `81b5ed5`) had no plan of its own. A `/do` ride
the player couldn't pay for gave the narrator "You cannot afford the fare
(777).", so the public story could name it. `beginTransit` now marks that
refusal `cantPay`, and the narrator gets "the ride doesn't work out."; the
player's reply still has the reason and the fare. Not tried on the real
narrator.
