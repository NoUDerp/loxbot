# A new `/do` stops one waiting on an answer (2026-12-21)

**Ask:** "New actions should cancel pending actions that are pending on a
response." A `/do` read as a steal asked "which person?"; the player dismissed
the private reply, which the bot can't see, so the question stayed open for its
60 s and every `/do` in that time got "Your last action is still under way."

**Change:**
- `openDoGate` is unchanged in order and stays synchronous. Its busy refusal
  carries `busy: true`. The slot it holds records, while the `/do` waits on an
  answer, how to stop that wait (`Gate.waiting(cancel)`), and a promise that
  settles when the slot is released.
- `performDoOutcome`, on a busy refusal: if the `/do` holding the slot is only
  waiting on an answer (`supersedeWaitingDo`), its wait is stopped, the new one
  waits up to 5 s for the slot to be released, then asks the gate again (the
  cooldown and the budget apply as usual). Mid model call or mid action: still
  "under way".
- A stopped wait ends as no answer: each question's existing no-answer path
  runs, so nothing is done ("You let it go (no answer)."; a trade offer
  "expired"). The stopped `/do`'s private reply adds "-# Stopped: you started
  another action." An answer that arrives first wins.
- The waits themselves stop (an `AbortSignal` through `askChoice`/`askYesNo`,
  `runReactionPrompt` and the trade's `askOther`): a private question's reply is
  cleared, a public one (the trade offer) deleted, so a withdrawn offer can't be
  accepted.

**Not changed:** other commands' questions (they don't hold `/do`'s slot); the
15 s wait between `/do`s.

## Review (2026-12-21)

A separate review agent found no way for two `/do`s to run at once, the lock
to leak, or a stopped `/do` to still act; all ten questions go through
`waitFor`, and every no-answer path does nothing. It found two bugs, fixed:

- **Limit:** the new `/do` stopped the waiting one before the hourly quota
  and the day's budget were checked, so a player at their limit lost both.
  `supersedeWaitingDo` now looks at both without spending and returns
  `'limit'`; the new one gets the limit reply and the old question stays.
- **Stop while posting:** a stop landing while the question was being sent
  was missed (a listener added to an aborted signal never fires); the
  question kept waiting its full time, still answerable. Both question paths
  check `aborted` once posted.

Also: the scene is built at the re-opened gate's time; the docs' AI-log
wording; a steal stopped at "take what?" has already rolled, as when that
question goes unanswered.

Breakage checks: 18 on the first version (16 caught; two tests added, both
then caught) and 10 on the fixes (9 caught, plus one more after a test was
added). The one miss: building the scene at the time before the up-to-5 s
wait, which nothing a player sees depends on.
