# Standing orientation button and starting over (2026-12-16)

**Asked:** "Yea build it. Also let the button be used to reset a character
from scratch (be sure to prompt about this)."

**Why:** the Begin Orientation button was only posted when a member joined,
so a GM who set the channel afterwards saw no button.

## Built (branch `feat/orientation-button`)

1. `/gm config orientation-channel` posts a standing Begin Orientation
   message (text channels only), remembers it as `orientation_button`,
   deletes the one it posted before, and tells the GM why if it can't post.
2. Pressing Begin with a character asks first (Start over / Keep my
   character; no answer in 5 minutes keeps it). Start over runs the same
   wizard in that message.
3. `startOver` (src/world/startOver.ts) deletes the old character and saves
   the new one in one transaction, so stopping partway or a refused name
   changes nothing. What is wiped and what is kept is listed in
   `WIPED_TABLES` / `KEPT_TABLES`; a test fails if a table naming a player
   is in neither.
4. Refused while travelling, aboard a flight, held in a cell or wanted, or
   within 7 days of the character being made; checked at the press and again
   at the save.
5. After the save the form is answered at once (Discord allows 3 seconds);
   revoking the old place, refreshing presence and deleting old room threads
   follow, best-effort. A later error says the character was made.

## Decisions to confirm

- **7-day wait** (`START_OVER_COOLDOWN_MS`): stops farming the starter
  1,000, but also stops a new player who picked the wrong species (species
  can't be edited). Leaving and rejoining already gives a fresh 1,000 with
  no wait and keeps items, so the wait mostly stops honest players.
- Unique carried items are destroyed, not dropped.
- Corpses, moderation records, the drip limit and the narration language
  are kept.

## Advisor review

- The form must be answered within 3 seconds; the cleanup ran before the
  reply. Now deferred first.
- After the save, an error said "try again" (and the wait would then
  refuse). Now it says the character was made.
- "unchanged" is said only if the old character is still there.
- An end-to-end test drives the whole start-over path with fakes.

## Independent review (after)

- Fixed: the form wait matched any orientation form from the player, so a
  wizard left open in another server (or a second one here) could take its
  submit and delete the wrong character. Each wizard's form now has its own
  id, and the wait checks the server.
- Fixed: keys to other players' rooms were deleted, but the player stayed
  in those threads. They are now removed from them.
- Fixed: if answering the form failed, the Discord steps after it were
  skipped (no view of the start, old room threads left). They now run anyway.
- Fixed: a character made again after leaving kept the old `created_at`,
  so it could start over at once. Re-registering now resets it.
- Docs: "daily" drip limit (it's hourly by default); the privacy wording on
  what's kept; the farming claim.
- Not fixed, reported: dropping items or giving them to another account
  before starting over keeps them, so the wait slows farming but doesn't
  stop it. Remains are labelled with the player's current character name
  (as already happens on a rename).
