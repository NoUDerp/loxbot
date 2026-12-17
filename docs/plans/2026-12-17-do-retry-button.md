# Try again after the /do wait (2026-12-17)

**Asked:** "when a player is throttled 'Give it a moment - you can act again
in 1s' it might be a huge pain to type it again, there should be a button to
repeat when the time comes up and it will resend the /do command".

## Built (branch `feat/do-retry-button`)

1. The gate's cooldown refusal, and only that one, carries `retryAt` (when
   the wait ends). `performDoOutcome` passes it out; `performDo` still
   returns just the reply.
2. `runDoWithRetry` (src/discord/doRetry.ts) shows the reply with the
   player's words quoted and a **Try again** button. The text (up to 300
   characters) stays in the running command, since a button id holds 100.
3. The button can be pressed at once: an early press waits out the rest
   (at most 15 s), then sends. Chosen over enabling it when the wait ends:
   no timer edit, and the player can press and move on.
4. A press runs the whole attempt again (fresh AI clients and movement
   deps, the full gate and limits). One press, one attempt. Offered up to
   3 times in a row; the button lasts 2 minutes, well inside the command's
   15-minute token, so a retried run's private questions still work.

No prompt changes, so no paid run.

## Independent review (after)

No way around the gate, no repeat without a press, no spending without one.
Fixed:
- A retry landing on "busy" (the earlier `/do` still waiting on answers)
  dropped the words with no button. Busy now offers Try again too.
- An error in a retried attempt left the reply on "Trying again…" and the
  handler added a second message; it is now shown in the reply.
- If answering the press failed, the button stayed though the `/do` still
  sent; the command's reply is now edited instead.
- The private question menus read any button as an answer; they now accept
  only their own (`ask:`).
- After the last round the quoted words are kept; "Trying again in Ns"
  counts to the wait, not the margin.
Not fixed: after a bot restart inside the 2-minute window the button does
nothing (nothing routes `do:retry`); the player types `/do` again.
