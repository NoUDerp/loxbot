# A harvest ends at death and when the shuttle leaves (2026-12-21)

Branch `fix/harvest-death-shuttle`. It fixes the two bugs left open in
`2026-12-21-harvest-endings.md`, plus what the separate review of that branch
and `fix/refused-move-mining` found.

## The two bugs

1. **Dying.** The session ran on where they died and paid out after the respawn.
   `killPlayer` now ends it in its own transaction, before the pack is emptied,
   so the haul lands on the corpse with the rest (the user's choice). The stack
   limit applies as it would have alive. A refused death changes nothing.
2. **The shuttle.** Boarding ends a session, but a passenger could start another
   before departure, and it ran on. `departFlight` now ends it for everyone
   aboard, and they keep the haul. Someone who wandered off and missed the
   shuttle keeps their session.

## From the review

These are older problems except the first two rows, which the earlier branches
introduced. No separate review was run on this branch.

| Finding | Done |
|---|---|
| A finished session whose haul doesn't fit no longer paid the engagement drip (a side effect of `fix/harvest-endings`) | Pays again: the drip is for finishing |
| "can't carry any of the 1 you gathered" | "can't carry the 1 you gathered" |
| The fuel or fare was taken, and the session ended, before the player was marked as gone. During the Discord calls in between, a harvest could be started that outlived the departure, and the same ride or flight could be paid for twice | The move is recorded before the first Discord call, as shuttles already did |
| `/move` said it had failed when Discord wouldn't show the new channel, though they had arrived | Logged; the arrival goes on |
| A session that ended while the bot was offline paid for the whole time offline | Settled at its own end, the first to end first |
| A slow finish post could end a session begun meanwhile | All due sessions end before the first post |
| `/do`'s refused ride ended in two full stops | One |
| Untested: timed replies, a booked seat or `/gm player move` ending a session, boarding keeping the haul | Tests added |

Recording the move first also fixed one the review didn't list: the "who's here"
list of the place left was refreshed while they were still in it, so it kept
showing them.

**Not changed:**
- A late session still gains time if someone else starts or leaves at the same
  node before the bot, just restarted, has settled it: `settleNode` shares up to
  now among everyone listed there.
- On a timed trip, an error while the departure is being posted still gives the
  error reply, though the trip is paid for and under way. The real Discord
  helpers catch their own errors there.
- The public finish line says when a player is at an item's limit. The user
  agreed that wording; it's theirs to change.
- "The ride doesn't work out" nearly always means too few credits, to someone
  who knows the code.
- Boarding, a shuttle leaving, `/gm player move` and death say nothing about the
  haul.

**Breakages:** twelve tried on the changed lines, plus `/gm player move` without
its line; each fails a test.
