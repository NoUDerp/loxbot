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
