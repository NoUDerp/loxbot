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
