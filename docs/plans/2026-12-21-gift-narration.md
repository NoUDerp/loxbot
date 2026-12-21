# Gifts are seen (2026-12-21)

**Ask:** "does giving other items already work? was it just the credits? is
there also a narrative for other players to see the giving action? there
should be". Giving items worked (`/give` and `/do`); only `/do`'s item gift was
narrated. `/give` posted nothing; a credit gift posted a plain ping.

**Choices (AskUserQuestion):** narrated line for `/give` items; credit gifts
narrated without the amount; ping the recipient of any gift.

## Design

- `/give` (item or credits) → `postGift`: the line narrator, like arrivals,
  where the giver is (`areaChannel`: the room's thread in a room), the plain
  line when narration is off or a check fails. The message pings only the
  recipient (`allowedMentions.users`).
- Credit gifts: the narrator is told "<giver> hands some credits to
  <recipient>." and never the amount; `numberNotIn` posts the plain line for a
  number it adds, in both narrators.
- `/do`: an item gift's narration and a credit gift's (new) narration carry
  `ping` to the post. `DoHooks.gaveCredits` and `creditGift.ts` are gone.
- The line narrator takes `with` (the recipient: profile and pronouns, none for
  the AI-blocked) and `sceneChannel` (a room's own earlier lines).
- A name on the blocklist: nothing is posted, as with `/do`. Plain lines
  escape markdown in names, in `/give` and `/do` (review: `/do`'s didn't).
- Review fixes: the recipient is pinged only if still there when the line
  posts (a mention in a private thread can add them back after their key was
  taken); the narrator is told a room gift is in a private room; the
  recipient's unchecked bio is screened for next time, as the giver's is.

## Risks

- A ping on every gift could be noisy if players pass items around a lot.
- The narrator could word a credit gift with a number word ("fifty credits");
  digits are caught, words are not. It never knows the amount, so any such
  word is a guess, not a leak.

## Checks

- Tests: gift poster (ping, fallback, escaping, blocklist, never throws),
  `/give` item and credit posting, line narrator (recipient profile, pronouns,
  AI-blocked, room lines, numbers), `/do` ping plumbing.
- Paid check ($0.006, DeepSeek V4 Flash, `npm run pronoun:check -- --lines-only
  --lines gift-item,gift-credits --workers 1`; docs/evals/2026-12-21-pronoun-check.md):
  30 lines, an item gift and a credit gift three times under each of none,
  they/them, she/her, xe/xem, fae/faer for every character.
  - 29 narrated. The one plain line was right: "her" with no pronouns set.
  - Credit gifts: 0 of 15 had a number or an amount ("a handful", "a small
    stack" of credits).
  - Pronouns: when one was used it was the given one, or "them" for both
    characters together; most lines use none.
  - Repetition: "presses … into Vael's palm" in many credit lines.
  - A first run with 4 workers skipped 26 lines: the guard counts spend in
    flight. `--workers` was added; 1 worker keeps a small cap accurate.
