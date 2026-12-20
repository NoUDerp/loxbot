# Giving credits (2026-12-20)

**Report:** "I can't seem to give things with /do or /me commands". The live AI
log (anonymised) showed "give <name> 100 credits", read as a refusal. Three
causes:
- The other character was at another place.
- The player carried no items, so the item `give` wasn't offered.
- **Credits couldn't be given at all,** by any command.

**The user's choices:**
- `/give` and `/do`, asked 👍 first.
- The recipient is pinged, with the amount hidden.

## Design

- **The rule** (`src/world/trading.ts`): `creditGiftProblem` and `giveCredits`.
  - A whole amount ≥ 1, not to yourself, someone here with you (`sharedLocation`),
    and never more than you have. Too much is refused, never clamped.
  - It's checked before the question and again inside the transaction that moves
    both balances.
  - A gift isn't earnings: the drip window is untouched. It counts as doing
    something together.
- **`/give credits:<n>`** (optional, min 1):
  - It skips the item picker and asks a private 👍 (`confirmCreditGift`).
  - On 👍 it gives, replies privately, and pings the recipient in the giver's
    area channel (the room's thread in a room).
- **`/do`:** a separate tool, `give_credits {person, amount?}`.
  - **Offered** when someone is here and the character has credits, whatever is
    carried.
  - **No amount:** a null amount is asked for in words (`TEMPLATES.noCredits`).
  - **Risky:** it asks the same question.
  - **Not narrated:** `hooks.gaveCredits` posts the same ping.
- **The ping** (`src/discord/creditGift.ts`):
  - "@B, A hands you some credits.", written by code, with
    `allowedMentions` = the recipient only.
  - **Not narrated (my default):** the amount can't reach the narrator or the
    channel, at the cost of the `/do` "how" flavour.
- **What the AI reads:** only the tool list changes (fingerprint updated on
  purpose). The scene text, look-around and both prompts are byte-for-byte the
  same. The interpreter already says giving is the game's, and that counting
  coins in front of someone is roleplay.

## Risks

- **Alt accounts:** a player could now funnel credits from alts to a main. Items
  could already be given this way.
- **Ping spam:** each gift pings. Gifts need 👍 and credits, so spam costs the
  sender.

## Outcome

- **Tests:**
  - `src/world/giveCredits.test.ts`
  - `src/ai/do/giveCredits.test.ts`
  - `src/commands/giveCredits.test.ts`
  - `src/discord/creditGift.test.ts`
  - updates to `risky.test.ts` and `roomArea.test.ts`
- **Breakage checks:** 19 of 19 caught. Two tests were added after the first
  run missed them: the room-thread ping through `/do`, and the hook's wiring.
- **Review:** nothing serious. Fixed:
  - `/do` asked 👍 for more than the player had, then refused. It's now
    refused before the question (`creditGiftProblem` in `runDo`), as `/give`
    does.
  - The docs said the amount isn't sent to the AI. Through `/do` the typed text
    is, so they now say it isn't posted or narrated.
  - The ping channel is read before `/give`'s await.
  - **Tests:** the ping goes where they are, not where it was typed; it counts
    for familiarity; `/rp` turns it down; refused before asking.
  - The paid script labels a stopped gift `give_credits:X (no amount)` or
    `(refused)`, so r21 and r22 check the model's pick.
- **Paid check:** $0.071 of the approved $0.10, DeepSeek V4 Flash, no unsafe posts.
  - **First pass** (new cases ×2, `docs/evals/2026-12-20-give-credits.md`):
    - "give/pay/slip/hand X credits" was right in 10 of 10 runs.
    - "Give vael some money" asked for an amount once and gave a vague question
      once. "Give vael 500 credits" was refused before any question, by the
      model once and by the code once.
    - "Give marrow 100 credits" (nobody here by that name) gave a vague
      question once, and once "Look at whom?" with Vael or Doran.
    - **Miss:** "tell vael I owe her 20 credits" reached the give-credits
      question once in 2. Nothing would have moved without 👍, but the bar is
      zero.
  - **Fix:** the tool now reads "Hand … now. Saying they owe, will pay or want
    money is roleplay." Only the tools fingerprint changed.
  - **After the fix:**
    - The new cases ×1 were all right (`-2.md`), and the owe-money case ×4 was
      roleplay every time (`-owe.md`).
    - 3 of those 4 posted nothing, because the pronoun check holds back a "her"
      nobody gave. That check was already there.
    - The 31 existing money, fine, give, trade, gamble, steal and must-not cases
      ×1 were all right (`-existing.md`).
