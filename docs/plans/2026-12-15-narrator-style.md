# Narrator style: voice, creativity, player language — plan

**Spec:** `docs/specs/2026-12-12-ai-interactions-design.md`, *Voice, creativity
and player language — design (2026-12-15)*. **Branch:** `feat/narrator-style`.

**Decisions (user, 2026-12-15):**
- A GM's voice **replaces** the built-in personality line.
- Creativity changes **style only**; no level changes a length limit.
- Narration is in English. A per-server option writes a `/do`'s narration in
  the player's language.
- Game nouns (items, creatures, resources, weather) and names stay in English,
  untranslated.

**Invariant:** with no voice, creativity medium and player language off, both
narrators' prompts and the interpreter's tools are byte-for-byte unchanged.
Tests compare against the prompts as built before this branch.

## Tasks

1. **Settings** — `src/ai/style.ts`.
   - `getCreativity` / `setCreativity` (`low|medium|high`; a missing or corrupt
     value means medium).
   - `getPlayerLanguage` / `setPlayerLanguage` (default off).
   - Voice storage: `getVoice`, `getVoiceMeta`, `setVoice`, `clearVoice`, and
     `takeVoiceScreen` (10 a day).
   - `normalizeVoice`: clean the text, fold line breaks, trim.
   - `voiceTextProblem` (free checks): empty, over 500 characters, blocklists
     (flagged), links and web addresses, Discord markup, `@`,
     out-of-character tells, prompt labels (export `promptLabelIn` from
     `profile.ts`), prompt markers.
   - `voiceForPrompt`: the blocklists checked again when the voice is used.
   - `LANGUAGES` (46 English names; not Persian) and `languageFrom(value)`.
2. **Policy** — `VOICE_POLICY` and the `'voice'` kind in `classify`.
   - `screenVoice(text, classifiers)`: one text, every classifier, fails
     closed.
   - `src/ai/safety/voiceCalibration.ts`: benign and hostile voices for the
     paid check.
3. **Prompts.**
   - `buildNarrationPrompt` and `narratorPrompt` take a style
     `{ voice, creativity, language }`.
   - The voice block replaces the personality line. Low and high replace the
     sensory-detail line.
   - `narratorPrompt` writes "in <Language>", plus the untranslated-words rule
     when the language isn't English.
   - Tests: the invariant above, each level, voice markers can't be closed,
     language wording.
4. **Interpreter language.**
   - `doTools(scene, { language: true })` adds an optional `language` enum to
     the seven actions, roleplay and clarify.
   - The parsed action carries `language` (only a listed name). Clarify passes
     it on to the action the player picks.
5. **Wiring.**
   - `narrate()` passes the voice and creativity.
   - `runDo` passes the voice, creativity and language (when the option is on)
     and logs the language.
   - The interpreter's tools follow the option.
6. **Commands** — `src/discord/voiceFlow.ts`.
   - Save: free checks, then the screen, then save, audit and mod-feed.
   - Show and clear.
   - Style: set or show, with a mod-feed line.
   - `/ai voice set|show|clear` and `/ai style`; `/ai status` shows the style.
   - Audit kind `voice`.
7. **Docs.**
   - The user guide (narrator and GM sections) and both unified docs.
   - `tests.md`, the spec's status and `PROJECT_STATUS.md`.
8. **Paid checks** (only with the user's OK).
   - Voice calibration.
   - The style gate, with low/medium/high × voices × languages and the
     lore-gift case at high.
   - Report the spend.
