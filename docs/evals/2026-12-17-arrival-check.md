# Arrival narration check — 2026-12-17

**Why:** on the live server both of a player's arrivals were posted as the plain
line ("Derpy arrives."). The AI log showed the narrator had answered both times.
One reply was "You amble into the main complex…", the other "A sun-charred man
with a squinty scowl…". Neither named the character, so the validator rejected
them (`missing "Derpy"`).

**How:** `npm run arrival:check` (src/arrival-check.ts). It ran four made-up
characters, each with an approved-style profile (pronouns, species, background,
demeanor and a short bio), arriving at two places: 8 arrivals per rep, 5 reps,
so 40 in all. The model was the configured narrator, `deepseek/deepseek-v4-flash`
at the default effort. A line passed if `inspectNarration` passed it, with the
character's pronoun families. The safety classifiers weren't called.

| Run | Prompt | Retry | Passed | First try | Calls | Spend |
|---|---|---|---|---|---|---|
| Before (`--before`) | as on master | no | 33/40 | 33/40 | 40 | $0.0019 |
| After | + `NAME_RULE` (first wording) | one, with `retryNote` | **40/40** | 35/40 | 45 | $0.0020 |
| After review | + `NAME_RULE` ("where the event line names a character…"); retry only when the name or the length is the whole problem | one | **40/40** | 35/40 | 45 | $0.0025 |

"Passed" here means the line checks passed. The safety classifiers weren't
called in this check.

**Before:** all 7 failures were `missing "<name>"`, and each one described the
character instead of naming them: Vael 4, Kestrel-9 2, Derpy 1. For example:
- "A glossy black corvid lands lightly, brass talon-ring glinting in the clear Retaw light."
- "A sun-charred man in a patched flight jacket arrives, squinting against the clear Retaw morning with a gruff scowl."

**After:** 5 first tries still left the name out, and all 5 retries named the
character. For example:
- 1st: "The sun-charred man in the patched flight jacket steps into the main-complex, squinting against the clear Retaw sky."
- 2nd: "Under the clear retaw sky, the main-complex door hisses open and Derpy steps through, his patched flight jacket catching the sunlight."

**Cost:** a retry happened about once in 8 arrivals. Each costs one more narrator
call (about $0.00005 here). It counts against the server's daily cap and the
player's daily share, but not the hourly limit.

Total spend for the three runs: **$0.0064**.
