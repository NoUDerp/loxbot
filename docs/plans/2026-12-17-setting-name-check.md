# The narrator names the place less: a code check — 2026-12-17

The user, after the prompt rule (fix/fewer-place-names, a40ae0e): "once again
address how the narrator is always saying the name of the location in the
narration; it's excessively repetitive for every message".

**Baseline (free, read-only):** the new detector over the 18 logged
narrations finds the place named in 13 ("landing-port-36", "Landing Port 36",
"port-space_elevator") and the one-word planet ("Retaw") in 6 more. The two
lines logged after the push (08:20, 08:21 UTC) still named it; whether the
bot had restarted onto the new prompt by then isn't known (a `/do` look at
08:25 shows the merged code was live by then).

**Change:** a line that names the setting gets one retry, saying which name.

- `settingNamed`/`settingNameIn` (`src/ai/narration.ts`): the slug or spaced
  name, any case, whole words. One-word names with no digit ("refinery",
  "elevator", "planet": live channel names) are words too, so only a capital
  counts ("beneath the Retaw sun"); a planet's "planet" word isn't its name
  ("planet-relaah": "Relaah"). A name the event needs is fine.
- Line narration (`narrate`) and `/do` (`runDo`): after the free checks,
  before the safety pass, so the second line passes all of them. Reduce, not
  ban: a second line naming it is still posted; one that fails keeps the
  first. A second call counts against the cap and the player's daily share;
  no retry after an earlier one, past the cap, or while paused or blocked.
- The AI log keeps `setting: {named, retried, stillNamed | kept}`: how often
  it fires and whether the retry worked, for free, from live use.

Not done: a paid check of how often the second line still names it (needs
the user's OK); the AI log will show it from real use.
