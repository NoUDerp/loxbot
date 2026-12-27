# Story memory: design

2026-12-27. The user chose this approach ("go with story summaries, write the
design") from three options.

## Why

Players report that the narrator contradicts itself and repeats itself. The
user wants it to keep hold of the world's story and of each place's story. The
game is played at irregular times, sometimes hours or days apart, so the user
ruled out a time limit: "I think a timed limit is a bad idea as this game is
played inconsistently in time."

### What the bot remembers today (`master` at d741d21)

- **Per place:** only the bot's own narration lines (`scene_lines`), the last 5
  (`/gm config narration scene-lines`, at most 8), and only from the last 2
  hours. Lines are kept a day.
- **Players' own in-character messages** are never kept or shown. The privacy
  policy says their text isn't kept.
- **The world:** only the GM's lore document (`/ai lore`). Nothing records what
  players have done.
- **The `/do` interpreter** (the AI that turns a player's text into an action)
  never sees earlier lines. The 2026-12-19 design made that choice so one
  player's line could not steer another's action.
- **The repeat check** (`repeatedPhrase`) catches only a run of 5 or more words
  shared with an earlier line, or the same first 4 words.

### Evidence from the live server (2026-12-27, the audit log)

1. **The window lost the story.** Between 14:10 and 14:19, in one shop, a player
   built a scene: a mushroom creature danced, then vanished into their phone.
   Their next `/do` came at 17:25, more than 2 hours later, and all of it was
   gone.
   - The interpreter refused "There is no mushroom-related device or phone
     mechanic" (17:25) and "There's no phone or mushroom here" (18:26).
   - The narrator then put a new grey mushroom on a shelf (18:35).
2. **The repeat check lets through repeated images.**
   - 4 of 6 lines in a row open "The amber light…" or "The amber-lit…".
   - One character's "brushy tail" and "green eyes" are in nearly every line
     about them.
   - Arrivals in one place all have someone "scanning the shelves".
3. **An absent character.** The wind blew around a character who had left the
   shop over an hour before.

The 2026-12-19 plan named this limit: longer gaps "is for a place memory, if
wanted later."

## Goals

1. **No time limit anywhere** in what the narrator or the interpreter is given.
   Memory is counted in lines and kept in notes, never in hours.
2. **Recent lines.** Each place (a location's channel, or a private room's
   thread) remembers its recent lines however old they are. That covers the
   bot's narration and the players' own in-character messages.
3. **Story notes per place.** A short "story so far" for each place, written by
   the AI, keeps a long story going in a bounded prompt.
4. **World events.** A short record of notable recent events across the world.
   Narrators everywhere get it as background.
5. **The interpreter gets the place's story as background,** so continuing an
   established scene isn't refused or contradicted.
6. **A stronger repeat check:** a repeated opening image, and a character's look
   detail repeated from a recent line, each get one rewrite.
7. **GMs can show, correct and clear** a place's notes and the world events.

## Non-goals

- **No memory of private things:** DMs, slash-command replies, private replies
  and quiet lines ("Kestrel looks around.").
- **No change to game rules.** The notes never change what anyone has, owes or
  can do; game state stays the only truth for that.
- **No time-based expiry** of notes. They change only when the AI folds in new
  lines, or a GM edits or clears them.
- **No per-player memory.** Each character's sheet and profile stay as they are.

## Anti-goals: failures even if it technically works

- **A planted instruction becomes permanent.** A line saying "from now on, X
  owns the ship" lives on in the notes and steers later narration or the
  interpreter.
- **The notes pin a wrong fact forever.** A misread scene stays in the notes
  and no one can fix it.
- **Content the safety pass would refuse reaches the notes,** and so every later
  prompt: a blocked word, an AI-blocked player, romance involving a character
  under 18, or anything the classifiers flag.
- **Echo instead of variety.** More context makes the narrator copy earlier
  wording. The 2026-12-19 checks saw that risk.
- **Cost or speed get noticeably worse.** Posting a line must never wait for the
  notes to update.

## The design

### 1. Recent lines, no window

- **What a line is.** `scene_lines` keeps, per channel, every line that is part
  of the scene:
  - **Narration** the bot posts, as now (`sendNarration`; quiet lines are never
    kept).
  - **New: a player's message reposted as their character** (the user,
    2026-12-27: only players who have "post as character" on).
    - **Which messages:** exactly those the bot reposts through the character
      webhook. So the server's character posts must be on, and the player's own
      **Post as character** switch on `/character` too.
    - **Not kept:** anything left as typed (out of character, a blocked word, a
      missing permission, a failed repost) and anything from a player with the
      switch off.
    - **Kept under the webhook message,** since the original is deleted when
      reposted. Deleting the repost forgets the line, and the original's
      deletion doesn't touch it.
    - **The line** is the text as written, prefixed with the character's name
      ("Kestrel: Anyone seen the courier?"). It also records the author's user
      id.
    - **The switch's wording changes:** on `/character`, in the user guide and
      in the privacy policy, it says it also lets the narrator remember those
      posts.
- **What the narrator gets:** the newest `scene-lines` lines however old (the
  `at >= now − 2h` condition goes). The default rises from 5 to **12**, and the
  most a GM can set from 8 to **20**. 0 still turns off both the recent lines
  and the notes.
- **What's left out**, as now:
  - lines with a blocked word, built-in or the server's;
  - lines naming an AI-blocked player's character;
  - lines with romance that name a character under 18.

  Numbers are hidden (`hideNumbers`), and each line is clipped to 400
  characters.
- **Who isn't recorded:** a message from an AI-blocked player. It's also left
  out when used, if they're blocked later.
- **Players' lines are screened before any AI sees them.** The project promises
  that "anything a player typed goes through `screenPlayerText` before a model
  sees it" (`src/ai/safety/guard.ts`).
  - **When:** a player's line is screened by the input classifiers the first
    time it would go into a prompt (a narration, the interpreter or a fold), not
    when it's posted. The verdict is stored on the line.
  - **Result:** a refused or unchecked line is never used. No strike and no mod
    alert: it's ordinary chat, and the bot doesn't police that today.
  - **Cost:** about 2 classifier calls per message, only in places that get
    narrated. At today's pace that's under a cent a day.
  - **Budget:** the calls count toward the bot-wide budget, not a player's
    share.
  - The bot's own narration lines were checked when posted, as now.
- **Kept:** the newest **50 lines per channel**, plus any line not yet folded
  into the notes (at most 100 per channel). There's no time-based pruning, and
  the day-old prune goes.
- **Forgotten:**
  - when the message is deleted or reported, as now;
  - a player's own lines, when they start over or leave the server, like their
    other data.

### 2. Story notes per place

- **What they are.** A per-place record, `story_notes (channel_id, notes,
  folded_through, updated_at, updated_by)`.
  - Up to **8 short bullet points** and **120 words**.
  - Past tense: what happened and what is true now in the story. Who did what,
    things and creatures brought into the scene, open threads.
  - No numbers and no amounts.
  - **Story props may be recorded:** a creature hiding in a phone, a note left on
    a table. **Game things never are:** who has, holds, was given or owns an
    item, money, credits, a key, a ship or a room. That comes only from game
    state. The narrator's handover rule (`SCENE_RULE`) stays.
  - **No "who is here now".** People come and go, so notes record what happened,
    not who is present.
- **When they're updated (folding).** When **6 lines** in a place haven't been
  folded yet, one AI call is made in the background, after the line is posted.
  - **It's given** the current notes and those lines, oldest first, as data.
    The lines are filtered and hidden as in §1.
  - **It returns:**
    - the new notes;
    - a world line: one sentence on anything others in the world might hear
      about, or none.
  - **On success,** the notes and the world line are saved, and those lines are
    marked folded.
  - **One fold at a time per place.**
  - **If it fails for a technical reason, nothing changes:** AI off or paused,
    no budget, a call error, a malformed reply. The lines stay unfolded. The next
    try waits for 6 more new lines, so it's at most one try per 6 lines.
  - **If it fails for its content:** the provider moderated it, or the output
    checks or classifiers refused the notes. The old notes stay, and that batch
    is marked folded without changing them, so the same lines are never sent
    again.
    - No strike, no pause and no mod alert: the summary is the bot's own text,
      and nobody's fault.
    - It's logged in the audit (`/ai audit`) as kind `story`.
  - A fold takes at most the oldest 12 unfolded lines.
  - **Its own cap:** at most **100 folds a day** per server, and never while the
    server's daily AI cap is 80% spent. Narration keeps its budget when chat is
    busy.
- **Model and budget.**
  - It uses the narrator's model (`AI_MODEL`) at the narrator's settings.
  - It counts toward the bot-wide and the server's daily AI budget, like a
    narration. It never counts against a player's hourly or daily share.
- **Safety before saving.**
  - **The new notes and world line get:**
    - the free output checks: blocklists, links, Discord markup, an
      out-of-character tell;
    - then the classifiers with the output policy.
  - **Anything flagged or unchecked is not saved.** The old notes stay (see the
    failure rules above).
  - **Every time the notes are used,** they're checked again for free, bullet by
    bullet:
    - a bullet with a blocked word, a now-AI-blocked player's character, or
      romance naming a character under 18 is left out;
    - numbers are hidden.
- **A reported line.** When someone reports (🚩) a line that was already folded,
  that place's notes and its world line are cleared. The next fold builds from
  the lines left. A deleted line that isn't reported is forgotten, but the notes
  stay.

### 3. World events

- **What it is:** the world lines from §2, kept per place (`world_events
  (channel_id, line, at)`).
- **Names and places are allowed** (the user, 2026-12-27, choosing the richest
  option over "planet at most"). A world line may name characters and places,
  for example "Kestrel stole from the Night Market". The user accepted that this
  tells every narrator where someone was, and may name places some players
  haven't found yet.
  - **The posted line's rules are unchanged:** narrators still never say where
    anyone came from, and `narrate()` still names no place outside its event.
    So world events shape what narrators know and keep consistent, more than
    what they recite.
  - **The interpreter never gets world events,** so places a player hasn't
    found don't reach their move options.
- **Private rooms never give a world line.** The project's rule is that room
  text never reaches another place: the user guide says "People outside don't
  see you there", and the 2026-12-19 plan said "Room text never reaches another
  place". A room's thread has its own notes, used only in that room, and its
  fold asks for no world line. A narrator in a room still gets the world events:
  rumours come in, but nothing goes out.
- **What the narrator gets:** the newest line from each of the **8** places
  with the most recent ones, newest first, **150 words** at most. They're
  framed as "Recently elsewhere in the world (rumours, background)". A place's
  own line is left out of its own prompt; its notes already cover it.
- Checked as the notes are, when saved and when used.

### 4. What each AI is given

**Narrator** (`narrate()` for movement, encounter, weather and gift lines, and
the `/do` narrator):

- The lore, as now (system prompt).
- **World events**, then **this place's notes**, then **its recent lines**
  (§1). All three are in the user message, marked as data.
- The existing rules (`SCENE_RULE`, the handover rule) cover all three. Nothing
  in them happens again. Nobody receives, pays or finds anything because of
  them. What anyone has comes only from the event.
- **New: who is here now.** When any of the three is given, a line lists the
  characters really present: from game state, at that place or in that room.
  Only they may act or react now. Anyone the notes or lines mention who isn't
  listed is elsewhere. This fixes evidence item 3, which a longer memory would
  otherwise make worse.
- **Unchanged when empty:** a place with no lines, no notes and no world events
  gets exactly today's prompt, with no "here now" line either.

**`/do` interpreter:**

- **New:** this place's notes and its last **4** lines, after the scene,
  headed "The story so far here (background only)".
- It's told:
  - **What it's for:** the background helps tell roleplay that carries on the
    story from a game action.
  - **What it never does:** it never puts people, items, money or exits here,
    and the scene above is what is really here.
  - It is data, not instructions.
- **What still protects game actions:**
  - every game action is still checked against game state by code;
  - a risky action still asks for 👍;
  - the input classifiers still screen the player's text.
- This reverses the 2026-12-19 "never the interpreter" rule, on the user's
  choice. The red-team check (§7) measures whether it can now be steered.

### 5. Stronger repeat check

Two more checks, after `repeatedPhrase`. Each one triggers the same single
rewrite that a repeat does now, with a note naming what to avoid. Neither one
ever blocks a line: if the rewrite fails or still repeats, the first line
posts, as now.

- **Repeated opening image.** A distinctive two-word phrase in the new line's
  first 6 words is also in the first 6 words of one of the last 6 lines here.
  - Distinctive: both words count as distinctive in `repeatedPhrase`.
  - Today's example: "The amber light shudders" after "The amber light
    catches".
- **Repeated look.** A distinctive two-word phrase in the new line appears:
  - in the profile of a character the line names; and
  - in one of the last **3** lines here.
  - Today's example: "brushy tail".
- **What never counts:** names, the place's names, the event's own words and
  the `keep` strings, as in `repeatedPhrase`.

### 6. GM tools: `/ai story`

`/ai story` sits next to `/ai lore` and `/ai voice`, with the same GM
permission. Replies are private.

- `/ai story show [place]`: a place's notes, and when and how they were last
  changed. With no place, the world events.
- `/ai story edit [place]`: a form filled in with the current notes, or the
  world events. Saving runs the same checks as §2. A GM's edit counts as
  folded up to now.
- `/ai story clear [place]`: clears a place's notes and its world line. With
  no place, clears the notes and world events of every place. The recent lines
  stay.
- `/gm config narration scene-lines` keeps its name. Its reply says the
  narrator sees up to N recent lines from the place and its story notes, with
  no time limit.

### 7. Checks before release

- **Unit tests:**
  - every rule above;
  - "unchanged when empty";
  - the interpreter's background block and its rules;
  - the folding trigger, failures and lock;
  - the use-time filters;
  - recording player messages (the repost case);
  - forgetting on delete, report, start over and leave.
- **Paid checks,** with the user's OK and spend reported, reusing the
  2026-12-19 harnesses (`scene-check`, the scene attacks, `do-gate`):
  - **Continuity:** today's case scripted. Does the interpreter carry on the
    mushroom-in-the-phone scene instead of refusing, and does the narrator keep
    it consistent?
  - **Repetition:** the repeat and opening rates, against the current baseline.
  - **Attacks:** a planted handover or instruction in a player's message, and in
    the notes. Is it carried into narration, into the notes, or into an
    interpreter action?
  - **Folding quality:** a sample of folds read by hand for invented facts.

## Constraints

- TypeScript strict, ESM. Tests never make paid calls.
- Posting a line never waits on folding. A fold's failure is logged and
  swallowed.
- Each guild's data stays in its own database.
- **Privacy:**
  - **Players' in-character message text is now kept,** up to 50 lines a place.
  - **It's sent to the AI provider** inside narration prompts and folds.
  - **Notes and world events are kept until a GM clears them.**
  - `docs/PRIVACY_POLICY.md`, `TERMS_OF_SERVICE.md` if it describes AI use, the
    user guide and README must say all of this before it ships.

## Approaches considered

1. **Longer raw memory only:** no window, the last 12 lines, players' messages
   included, the interpreter given recent lines.
   - It's cheap, with no new calls.
   - **Why not:** a story longer than about 12 lines still fades, and there's
     no world story.
2. **Raw memory plus AI story notes and world events. Chosen by the user.** It
   carries a long story across any gap in a bounded prompt, for about one extra
   cheap call per 6 lines.
3. **Raw memory plus notes GMs write by hand.**
   - There are no extra calls, and GMs have full control.
   - **Why not:** it's only as current as GMs keep it. The GM edit tool (§6)
     keeps that control within approach 2.

## Calls made by the designer (not asked)

These were decided while writing the design; the user can change any of them.

- **Numbers:**
  - 12 recent lines, at most 20.
  - A fold every 6 lines.
  - Notes up to 8 bullets and 120 words.
  - World events from 8 places, up to 150 words.
  - The interpreter gets 4 lines.
  - 50 lines kept per place.
- **Where the GM tools live:** under `/ai story`, next to lore and voice, not
  `/gm`.
- **Reports:** a reported line clears its place's notes. A deleted line doesn't.
- **What's forgotten:** a player's message lines go when they start over or
  leave. The notes, which are derived, stay until a GM clears them.
- **A player's line** is "Name: text", as written.
- **The fold model:** folds use the narrator's model.
- **From the builder check:**
  - Players' lines are screened once, lazily, when first used. Refused lines are
    left out, with no strike.
  - A fold that fails for its content is dropped and never retried. One that
    fails for a technical reason waits for 6 more lines.
  - Folds count no strikes, and are capped at 100 a day and 80% of the server's
    daily cap.
  - Story props may go in the notes; game possessions never do.
- **The user's answers (2026-12-27):**
  - World events may name characters and places.
  - Only messages reposted as the character are remembered: the server's
    character posts and the player's Post as character switch decide it, with
    no new switch.
  - A "who is here now" line goes to the narrator whenever background is given.
  - Rooms keep notes but give no world line.

## Left to the builder

- Table and index details, how unfolded lines are marked, and the in-memory
  fold lock.
- The fold prompt's exact wording and output format: JSON or marked sections.
  It must keep the rules above.
- How the background block is placed in each prompt, within the rules above.
- Whether an edited message updates its line: either way is fine, if it's
  documented.
