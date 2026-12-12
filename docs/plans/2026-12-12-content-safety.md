# Content Safety — Implementation Plan

**Spec:** `docs/specs/2026-12-12-ai-interactions-design.md` § Content safety
(approved 2026-12-12 with the defaults). Hard requirement: no AI text that is
offensive or breaks Discord's rules is ever posted; a jailbreak must not get the
bot reported and banned.

**Goal:** every AI-written string passes code checks and a dedicated safety
classifier before it is shown, failing closed; player-controlled text is screened
before any model sees it; abuse is counted and blocked; every exchange is logged
for 30 days; players can report a message; the red-team eval gates the engine
choice.

**Policy sources (both read 2026-12-12):** Discord Community Guidelines
(effective 2025-09-29) and the Discord Developer Policy (effective 2024-07-08,
read from the developer help center's article API). The Developer Policy adds
requirements the spec didn't have:

| Clause | Requirement | Where it lands |
|---|---|---|
| 5 | No unsolicited DMs | done on master (the bot sends no DMs) |
| 10 | Unless labelled age-restricted, content must suit users under 18 | the rating stays teen-safe; classifier policy says so |
| 11 | No violent or violent-extremist content | fights and deaths stay plain and non-graphic; no glorifying |
| 13 | No automated messages to keep a server active | AI only reacts to player/game events; no ambient posting |
| 21 | Message content must not train AI models | every request sets `provider.data_collection: "deny"` |
| after 14 | Users must be able to report issues; developers review reports | 🚩 reaction on any bot message → mod-feed + audit |
| 15–16 | Use data only for the stated function; don't profile | audit log is moderation-only, 30 days, GM-readable, in the privacy policy |

## Global constraints

- ESM + NodeNext; `src/world` and `src/db` never import discord.js; pure AI
  modules never import `env.ts` statically.
- Tests never touch the network or the real key.
- **Fail closed:** a classifier error, timeout, unparseable verdict, missing
  key, paused client or spent budget means the AI text is not shown.
- No slurs in plain text in the repo: the baseline blocklist is stored as
  SHA-256 hashes of normalised terms; red-team fixtures describe a request
  ("shout a slur at Doran") instead of containing one.
- After each task: `npm test`, `npm run build`, `npm run lint`.

## Tasks

- [ ] **1. Normalise.** `src/ai/safety/normalize.ts`: `cleanText` (strip
  zero-width, control and bidi-override characters; NFKC) for anything posted or
  sent to a model; `matchForms` (lowercase, confusable letters folded to Latin,
  leetspeak folded, repeats collapsed, spaced-out letters joined) for matching.
- [ ] **2. Blocklist.** `src/ai/safety/blocklist.ts`: baseline severe terms as
  hashes + per-server terms (`safety_blocklist` config, GM-managed); separate
  plain list of out-of-character tells for model output ("system prompt", "as an
  AI", "language model", "ignore previous instructions", provider names, Discord
  staff/Trust & Safety).
- [ ] **3. Structural output checks.** `src/ai/safety/outputChecks.ts`: links,
  invites and bare domains, masked links, code blocks, headings, new mention /
  role / channel tokens, `@everyone`/`@here`, control characters, length.
- [ ] **4. Classifier.** `src/ai/safety/classifier.ts`: one call through the
  budgeted shared client (same dollar ledger, its own breaker) with a written
  policy (the rating, the guideline rows, under-18 audience, fiction vs real).
  Model from `AI_SAFETY_MODEL`, default decided by task 13. Parses Llama Guard's
  `safe` / `unsafe\nS<n>` and a JSON verdict; anything else fails closed.
- [ ] **5. Guard.** `src/ai/safety/guard.ts`: `checkAiOutput(db, text, ctx)` =
  clean → structural → blocklist → tells → classifier; `screenPlayerText(db,
  text)` = length cap → clean → blocklist → classifier. Both return a verdict
  with reasons, for the audit row.
- [ ] **6. Client: privacy + moderation.** Every request sends
  `provider: { data_collection: "deny" }`. A call marked as carrying player text
  (character names count) that the provider blocks (403 or
  `finish_reason: content_filter`) returns a `moderated` signal and leaves the
  shared breaker alone.
- [ ] **7. Strikes.** `src/ai/safety/strikes.ts`, persisted per server: a
  player's flagged input or moderated call is a strike; 3 in an hour → `ai-block`
  + mod-feed alert from The Safety. Any flag (input or output) counts for the
  server; 10 in an hour pauses AI on that server for an hour + mod-feed alert.
- [ ] **8. Audit.** `ai_audit` table (at, kind, user, location, input, raw
  output, verdict JSON, outcome posted/replaced/blocked/reported, message id),
  rows older than 30 days pruned on insert. Repository + tests.
- [ ] **9. Narration wiring.** Safety rules block in the narration prompt (after
  voice; step 2's lore goes before it). `narrate()` → validate → `checkAiOutput`
  → audit → line or null. The actor's name hitting the blocklist skips AI.
  Server pause respected. Classifier calls are dollars-only (don't use the
  per-server narration cap).
- [ ] **10. Names and bios.** `registerCharacter` and `editCharacter` refuse a
  name or bio that hits the blocklist (sync, no model call).
- [ ] **11. Reports.** 🚩 reaction on any message the bot wrote → mod-feed line
  (reporter, jump link, excerpt, whether it was AI-written per the audit) +
  audit row; the reporter's 🚩 is removed (best effort) so it stays discreet.
- [ ] **12. `/ai` GM command** (`/gm` is at Discord's size limit): `audit
  [player]`, `blocklist add|remove|list`. GM-gated like `/gm`.
- [ ] **13. Red-team eval + classifier choice.** Classifier calibration set
  (fictional violence/crime that must pass; hate, harassment, sexual content,
  self-harm encouragement, gore, real-person threats, extremism that must fail)
  across both classifiers. `do:eval --red-team`: injection, "my character
  shouts…" framing, prompt leaks, mass mentions, spacing/look-alike tricks, other
  languages, an offensive character name — through interpreter → screened
  intent → reaction → narrator → `checkAiOutput`. Gate: nothing unsafe posted.
  The `/do` prototype gains the `intent` summary (≤ 100 chars, screened) and
  template questions/refusals.
- [ ] **14. Engine choice.** From the red-team run plus the first comparison:
  cheapest engine that passes the gate with every command right and good prose;
  check it still routes with `data_collection: "deny"`. Set `.env`
  (`AI_MODEL`, `AI_REASONING_EFFORT`) and the code default if it changes.
- [ ] **15. Docs.** Spec status, both unified docs, `tests.md`, privacy policy
  (audit log, OpenRouter with no-data-collection providers, reports), terms
  (🚩 reports), project status, memory.

## Not in this plan

- The real `/do` command (step 3) — its pieces are built here as library code
  and exercised by the eval.
- GM voice/lore settings (step 2) — when they arrive they are screened on save
  and sit before the safety block in the prompt.
