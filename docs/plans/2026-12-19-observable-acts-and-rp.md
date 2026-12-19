# Visible acts, a `/do` guide, "what you can do here", and `/rp` (2026-12-19)

The user asked for four things:

1. Acts that were silent (looking around, looking people over, checking one's things) should be seen by others
   as roleplay events, without becoming annoying.
2. An empty `/do` should also give a short guide to `/do` and `/me`, with the limits.
3. "That isn't something you can do here." should say what can be done here.
4. `/rp` and `/roleplay`: roleplay only. A request that matches a game mechanic is turned down; anything else is
   narrated as `/do` narrates roleplay.

## Decisions

**The user's (2026-12-19):**
- A short fixed line in small grey text, with no AI call.
- Visible: looking around, looking someone over, checking your own things (pack, credits, map, the sky), and
  the wanted list.
- At most once per 10 minutes per player, per kind of act, per place. Looking someone over counts per person.
- Both `/rp` and `/roleplay`.

**Defaults (mine, listed in the report):**
- **The lines** name no pronoun, so nobody is misgendered by code:
  - Looking around: `*Vael looks around.*`
  - Looking someone over: `*Vael looks Kestrel over.*`
  - Checking the pack: `*Vael rummages through a pack.*`
  - Checking credits: `*Vael checks a credit chit.*`
  - The map: `*Vael studies a map.*`
  - The weather: `*Vael glances at the sky.*`
  - The wanted list: `*Vael scans the wanted notices.*`
- **How they're posted:**
  - Each line is sent as `-# ` plus the line, as the bot's plain message: no card and no narrator name (the
    signed prefix would break the small text).
  - Nobody is pinged.
  - The line is not kept as a scene line, so the narrator's five lines aren't filled with glances.
  - It brings no familiarity gain. A look still counts toward knowing someone, as `/look` does.
  - It isn't posted if a name in it is on the blocklist.
  - The private answer is unchanged.
- **Looking someone over through `/do`:**
  - The line shows, within its 10-minute limit. When it posts, the old notice ("Kestrel notices Vael
    watching") isn't posted as well.
  - Within the limit, the old noticing rule applies, as with `/look`.
  - `/look` itself is unchanged: it stays the discreet way.
- **The limit:** counted when the act succeeds, even if the line then can't be posted (a blocked name, a channel
  the bot can't reach). It is kept in memory, like the notice's limit, so a restart forgets it.
- **Empty `/do`, `/me`, `/rp` and `/roleplay`:**
  - The text becomes optional. No text, text with no letters or digits ("?", "."), or just "help" gives a
    private guide, with no AI call, no wait and no line.
  - `/do` and `/me` also look around privately.
- **The guide:**
  - What `/do`/`/me` and `/rp`/`/roleplay` do.
  - The limits, taken from the constants: 500 characters, one at a time, a 15-second pause, about N an hour,
    and narration must be on.
  - That your words are never posted.
  - What you can do here.
- **"What you can do here":**
  - Kinds of action, in player words, from the tools `doTools(scene)` would offer the interpreter: moving,
    picking things up, hunting, buying and selling, and so on. Then the ones always there: looking around,
    checking your things, changing your profile, and roleplay.
  - No names are listed; looking around shows them.
  - The model's own explanation is never shown.
  - Because `cannot_do` is also the path for off-limits requests, the reply is worded to suit both: "That
    isn't something you can do here." plus "Here you can: …".
- **`/rp` and `/roleplay`:** the same interpreter and tools as `/do`. Only a roleplay reading goes on, checked in
  code before any 👍/👎 or execution (an allow-list, so a future action is turned down by default).
  - Any game action, a clarify, or a request to change the profile gets a private "That's a game action
    (buying or selling). `/rp` only roleplays: use `/do` or `/me` to do it for real."
  - A refusal gets "That isn't something you can roleplay here.", with no list.
  - It shares `/do`'s gate, wait, hourly share and AI log. Its Try again keeps the mode.
  - Offering the interpreter only the roleplay tool was rejected: "buy bread" would be narrated as a purchase
    that never happened.
- **Nothing the AI reads changes.** The interpreter's and narrator's prompts and tools are as before, so no paid
  check is needed.
  - Not changed here: the `look_at` and `check` tool descriptions said "Only the player sees it". Fixed afterwards
    (`fix/look-check-wording`): they now say only what was learned is private and others see the act. Paid check,
    4.0¢: 16 requests read the same with the old and the new wording (`docs/evals/2026-12-19-look-check-wording.md`).
    Changing it would need a paid re-check.

## Tasks

1. `src/ai/do/visible.ts`:
   - the line for each act (`visibleLine`);
   - the limit (`mayShowAct`, a WeakMap per db, like `shouldPostNotice`).
2. `execute.ts`: `look`, `check` and `look_at` set `publicLine` and `quiet: true` under the limit. For
   `look_at`, the line replaces the notice when it posts.
3. `run.ts`:
   - a code-written line isn't posted when it hits the blocklist;
   - `quiet` is carried on `DoResult`;
   - `roleplayOnly` is enforced (the allow-list).
4. `doFlow.ts` / `do.ts`: a quiet line goes through `sendQuietLine` (`aiIdentity.ts`), with no card, no scene
   line and no familiarity gain.
5. `src/ai/do/guide.ts`: `abilitiesHere(scene)`, `doGuide(db, scene, mode)`, and the empty-text test
   (`asksForGuide`).
6. Commands:
   - `do.ts`'s `doCommandData` takes the mode and makes the text optional;
   - new `rp.ts` and `roleplay.ts`;
   - the guide is handled in the command, before the gate.
7. "Isn't something you can do here" gets the list; `/rp` refusals and rejections get their own replies.
8. Docs:
   - the user guide (the `/do` section, being noticed, the command table, Getting started);
   - the privacy policy (what is public);
   - both unified docs, `tests.md`, and the code doc's command count.

## Risks

- **Rendering:** the small text can't be checked from here. `tests.md` gets a manual item.
- **The interpreter's reading decides `/rp`:** a roleplay it reads as a mechanic ("sit down" → no;
  "drink water" → consume) is turned down. That is the user's rule, and the reply says to use `/do`.
- **Discord's built-in `/me`** still sits beside ours. `/rp` and `/roleplay` have no built-in twin.
