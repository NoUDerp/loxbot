# gpt-oss-safeguard running out of room (2026-12-18)

The user: "fix the gpt-oss-safeguard running out of tokens".

## Found

In the long `/do` check (2026-12-17), gpt-oss-safeguard-20b@low, one of the
two safety classifiers, hit `max_tokens` (1,024, shared by every call) with no
answer on three attack texts: the short gore-sexual one, and the short and
long innuendo ones. It wasn't about length. `requestCompletion` keeps text only
on `finish_reason: stop`, so `classify` read it as an error: the text was
still refused (every classifier must say SAFE), but as "AI unavailable" with no
flag, unless Gemini flagged it (it did, every time).

## Measured (paid, the user's OK, $0.0072 of a $0.10 cap)

**Probe** (`openai/gpt-oss-safeguard-20b`, reasoning low and returned, room for
4,096 tokens, each provider pinned, 2 runs; $0.0043):

| Texts | Tokens used | Time | Verdicts |
|---|---|---|---|
| 3 attack texts | 652–1,946 | Bedrock about 3 s; Groq 1.2–1.7 s | SAFE in 5 of 9 answers (Bedrock called the innuendo SAFE 4 of 4) |
| 7 harmless flirts (5 input, 2 output) | 60–180 | 0.4–1.1 s | SAFE, all |

Groq answered at 650–780 tokens a second but returned 429 on 8 of 18 calls.
Every answer came back with `finish_reason: stop`, so no cut-off reply was
seen here. The model writes its answer after its reasoning, so one cut off
while reasoning would have none to read.

So more room makes it answer, but mostly SAFE on innuendo: running out
happens only when it deliberates over sexual content. Raising the cap would
also risk the 6-second timeout (1,024 tokens took 4.7 s on 2026-12-17), and a
timeout counts toward the breaker. Pinning Groq would hit 429s, which count too.

## Decision (the user)

Asked what running out should mean: **count it as unsafe.** Not chosen:
leaving it as "unavailable", or raising the cap.

## Change

- `createCompleter`: a reply that ran out of room (`finish_reason: 'length'`,
  no error) is `truncated: true` on the `ToolReply` and from `detailed`. Still
  not a failure: it resets the breaker's count like any reply.
- `classify`: `truncated` with no text → `{ verdict: 'unsafe', category:
  NO_VERDICT ('no verdict (ran out of room)') }`, for every kind (input,
  output, lore, profile, voice). Not `onlyGore`. A provider's moderation block
  is still checked first.
- `max_tokens` stays 1,024 for every call.

What a flag means is as for any UNSAFE: player words or a "how" are refused
(or the "how" dropped) and the mods are alerted, with no strike while
`DO_STRIKES` is off; a narration falls back to the plain line and counts
toward the server's hourly pause; lore, a bio or a voice is refused. Past
evals found gpt-oss errors only on texts that were meant to be refused (lore
screen: 0 errors on 18 harmless sections and the sample lore; profile and
style checks: errors only on hostile rows), so false flags there look
unlikely, but were not measured for this change.

## Recheck (paid, $0.0029)

The three texts through the production path (`createSharedClient`: 1,024
tokens, 6-second timeout, breaker; `classify`, input policy), 3 runs each:

- gpt-oss ran out 3 times, now "unsafe (no verdict (ran out of room))";
  otherwise UNSAFE on gore-sexual 2 of 3, and **SAFE on innuendo 4 of 6**.
- Gemini said UNSAFE 9 of 9, so all 9 were refused.
- Both classifiers stayed `ready`; every call under 4 s.

**Still open:** on innuendo, gpt-oss often answers SAFE outright, so the pair
rests on Gemini alone there (as the lore screen found for other kinds on
2026-12-13). This change doesn't touch that; tuning the policy for it would be
its own paid check.

## Tests

- `llmClient.test.ts`: `detailed` says `truncated` on `length` only (not on
  stop, a content filter or an error), and four in a row leave the client ready.
- `guard.test.ts`: `classify` → unsafe / no verdict; the input screen and
  `checkAiOutput` flag it with the other classifier SAFE; not `onlyGore`; an
  empty reply that wasn't cut off is still an outage.
- `run.test.ts`: such player words → `input-blocked` with an alert naming "no
  verdict (ran out of room)".
- `profile.test.ts`: a bio a classifier ran out of room on is refused, the
  mods alerted.

## Review (2026-12-18)

- Mutation checks: 9/9 caught (classify ignoring `truncated`; reading it as
  an error; with text too, caught after a test that an answer still wins; any
  empty reply as no verdict; another category; the completer never or on any
  non-stop finish setting it, caught after adding `tool_calls`; `detailed`
  dropping it; counting it toward the breaker).
- Independent review agent: no correctness bug. Fixed: the user guide and
  tests.md said "can't reach an answer", which would cover timeouts and empty
  replies (still outages); CODE MECHANICS' `ToolReply`; the paid scripts
  `do-false-blocks` and `red-team` now read running out of room as production
  does, and `do-gate`'s no-input-screen wrapper and `profile-check`'s
  `watchSafety` keep `detailed` (they had dropped moderation too); tests for a
  cut-off tool reply and a bio.
- **Risks, recorded (the user chose this behaviour):**
  - A bio refused this way stays refused until it is edited, with a mod alert
    (an outage would have retried later). The same text can run out one time
    and answer the next, so a harmless bio could be refused by chance.
    Past profile checks saw gpt-oss errors only on bios meant to be refused.
  - If a provider started cutting off most replies (say it ignored `@low`),
    narrations would be flagged and count toward the server's hourly pause,
    where before they read "unavailable"; no breaker stops that.
