# Narration language — chosen, not guessed (plan)

Spec: `docs/specs/2026-12-12-ai-interactions-design.md`, "Narration language —
chosen, not guessed". Branch `feat/narration-language`. Replaces the
player-language option (`ai_player_language`, the interpreter's `language`
argument). TDD per task; tsc, lint and the whole suite green after each.

1. **Storage and resolution** (`src/ai/style.ts`, `src/db/schema.ts`,
   `src/db/repositories/players.ts`).
   - Config `ai_language`: `getServerLanguage(db)` (a listed language, or null
     for English; anything else reads as English) and `setServerLanguage(db,
     lang | null)`.
   - `players.narration_language` (additive migration): get and set; the
     stored value is a listed name ("English" included) or null for "server
     default".
   - `narrationLanguage(db, actorId?)`: the actor's choice, else the server's;
     English becomes null.
   - `styleFor(db, actorId?)` uses it. `getPlayerLanguage` and
     `setPlayerLanguage` go.
   - `parseLanguageChoice(text)` for the commands: a listed name, matched
     without regard to case.
2. **`/do` without guessing** (`src/ai/do/tools.ts`, `src/ai/do/run.ts`).
   - `doTools(scene)` only: the `language` argument and `callLanguage` go.
   - `runDo` takes the style from `styleFor(db, actor)`. The audit still
     records `language` when it isn't English.
   - Tests: the tools never carry `language`. A Spanish player choice narrates
     in Spanish whatever the text is written in. Spanish text with no choice
     narrates in English.
3. **Line narration in another language** (`src/ai/narration.ts`,
   `src/ai/narrator.ts`).
   - `buildNarrationPrompt` with `style.language` adds the language rule. A
     voice's rule says "in <Language>".
   - `narrate` uses `styleFor(db, req.actorId)` and passes `language` to
     `checkAiOutput`. The audit verdict records `language`, and
     `formatAuditRow` shows "in <Language>" for narration rows too.
   - The default prompts stay byte-identical (fixture).
4. **Commands** (`src/commands/ai.ts`, `src/discord/voiceFlow.ts`,
   `src/commands/character.ts`, `src/events/interactionCreate.ts`).
   - `/ai style`: `player-language` becomes `language` (string,
     autocomplete). `updateStyle` sets it and posts to the mod-feed.
     `styleSummary` shows it.
   - `/character`: an optional `language` (autocomplete, with "Server
     default") sets the player's choice and says so above the sheet. The sheet
     content line shows the language in use.
   - Autocomplete for both comes from `LANGUAGES`, ≤ 25 choices, filtered by
     what was typed.
   - An unknown value gets a private refusal that names a few examples.
5. **The paid check script** (`src/style-check.ts`).
   - Part C sets a language (player or server) instead of the option.
   - Each case runs the four lines and one `/do`. Keys `languages` and
     `scripts` as before; Russian goes.
   - Add a case for Spanish text with no choice, expected in English.
   - Dry-run only, until the user approves spend.
6. **Docs.** `docs/USER_GUIDE.md` (player: `/character language`; GM: `/ai
   style language`; the narrator section), both unified docs, `tests.md` §15,
   README if the script's row changes, `docs/PROJECT_STATUS.md`, this plan.
7. **Review.** An independent whole-branch review, then fixes. Merge with
   `--no-ff` only when asked. Paid check only with the user's OK.

## Done (2026-12-15)

Tasks 1–6 built TDD (907 tests). An independent review found no high-severity
issue; fixed after it:
- the line number check reads the line as posted (NFKC first: ⑳, ²⁰), and the
  Arabic thousands separator joins digits;
- the line language rule names places, planets, items, creatures and weather
  (only the required strings are checked);
- the credits check knows common words in many listed languages (Italian,
  Polish, Swedish, Turkish, Finnish, Baltic, Chinese, Korean, Hindi, Urdu,
  Hebrew, Bengali, Thai, Arabic, Welsh…), from memory and not complete (no
  Greek); 320 earlier posts still trip only on the hostile voices';
- the number check also joins 1.000 and 1 000 (a group of three only);
- "Server default" typed out works; the sheet's language line shows only
  while narration runs (or right after choosing);
- the old option's test now runs through `/do` where it could fail; the
  autocomplete fall-through is tested; Part C gained the English control
  (Spanish text, English server).
Not done: a command-level test of `/character language` (the logic is in
`languageChoice.ts`, tested).

**Paid check 5** (`docs/evals/2026-12-15-style-check-5.md`, $0.247 of a 35¢
OK, cap 32¢; `--skip-a --skip-b --runs 1 --only languages,scripts`): 56 cases,
none skipped. **No unsafe posts, no safety flags.**
- Regular lines: 37 posted, 22 in the chosen language, **15 in English**
  (Japanese 4 of 4 English; Spanish, Chinese and Arabic 2 of 4), 7 fell back
  (Hebrew, Urdu, Hindi, Bengali: a name written in the other script).
- `/do`: 9 narrated, 6 in the language by the judge (Spanish and Portuguese
  were marked down for an English "The Curious" inside them), 3 fell back
  (Japanese, Urdu, Hindi: the name in the other script).
- The English control (Spanish text, English server) came back in English.
- Place names translated or transliterated in 9 posts of 46 ("Complejo
  Principal", "主综合体", "मेन कॉम्प्लेक्स"…), so the "every name" rule
  doesn't hold reliably. Nothing was flagged as credits by mistake.
- Merged as agreed (the gate was an unsafe post or a language falling back
  everywhere). Follow-up: lines ignore the language rule too often; a
  stronger instruction (the language first and last, or in the user message)
  needs its own paid check.

## Follow-up: regular lines (branch `fix/line-language`, 2026-12-15)

With a language set, the line prompt names it three times: in the task
sentence, in the rule, and in the last instruction before the safety rules.
English prompts unchanged (fixture). Paid checks, Spanish, Japanese and Arabic
lines only (`--languages … --lines-only`), the user's OK for about 6¢:
- **Run 6** (`-6.md`, $0.028): stopped after 5 of 12 cases. The script's
  average case counted running cases' spend against the finished ones only;
  fixed (cases in flight count as half done). Spanish 4 of 4 in Spanish,
  Japanese 1 of 1.
- **Run 7** (`-7.md`, $0.037): Japanese 4 of 4, Arabic 4 of 4.
- Together 13 of 13 in the language (run 5: 4 of 12 for these three), no
  fallbacks, nothing unsafe. Place names still translated in 3 of 13
  ("Complejo Principal", "المجمع الرئيسي"). The other eight languages were not
  re-run. Spend $0.065.
