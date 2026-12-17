# Arrivals narrated with the character's name — 2026-12-17

**The problem.** The user saw "Derpy arrives." where the narrator should have
written something. The AI log had both of Derpy's arrivals: the model had
answered, but described the character from the profile instead of naming them
("A sun-charred man with a squinty scowl…"). The validator needs every required
string, so the plain line was posted.

**The fix.**
- `NAME_RULE` in the line-narration prompt: where the event line names a
  character, call them by that name; a description goes with the name, never
  instead of it.
- One retry in `narrate()`, told what it missed (`retryNote`). It happens only
  when a left-out required string, or the length, is the line's whole problem.
- Measured with `npm run arrival:check` (paid, made-up characters; user OK, up
  to $0.10): 33/40 → 40/40. Report: `docs/evals/2026-12-17-arrival-check.md`.

## Independent review (2026-12-17)

Fixed:
- A line that broke a content rule could still be retried when the first
  failure found was the length or the name: a link in a long line, or credits
  in a line missing the name. Now a lenient inspection must pass, with the
  blocklist checks, before any retry.
- The retry skipped checks the first call makes: narration off, paused, a GM
  block landing during the first call, classifiers not ready. They are made
  again before the retry.
- `NAME_RULE` could push "You best the Gravewolf!" toward a name. It now
  applies only where the event line names a character.
- The retry note repeats the line's language when it isn't English.
- The script could overshoot its cap. It now checks before every call, counts
  an unreported cost as the spend hold, bounds reps, and has `--before` to
  reproduce the old prompt.
- Docs: "classifiers not run" is stated; the too-long retry is in the guide;
  the stale `LIVE_TIMEOUT_MS` comment is fixed; `PROFILE_CLOSING_LINE` has its
  comment back.
- Tests: the too-long retry, a hidden content failure, an unsafe second
  line, a block during the first call, `retryNote` on its own.

Not changed: a narration that is retried can take up to twice as long, and
later lines in that channel wait behind it (lines post in order).
