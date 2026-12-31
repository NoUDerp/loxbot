# Cards for glances, notices and channel questions: plan

2026-12-29. The user: "the look around messages don't seem to have an icon or
placard, they're just terse notices … I think all messages should be in the
placard format, it's very easy to pay attention to the narrative there". The
proposal was approved: "yes, build the cards like that".

## What changes

- **A `/do` glance** (look around, look someone over, check pack, credits, map,
  weather, wanted notices or a ship's hold) was one small grey line
  (`sendQuietLine`, "-# *Kestrel looks around.*"). It becomes a narration card
  whose only line is a bold icon line:

  | Act | Card |
  |---|---|
  | look | 👀 Kestrel looks around |
  | look_at | 👁️ Kestrel looks Vael over |
  | inventory | 🎒 Kestrel rummages through a pack |
  | credits | 💳 Kestrel checks a credit chit |
  | map | 🗺️ Kestrel studies a map |
  | weather | 🌤️ Kestrel glances at the sky |
  | wanted | 📜 Kestrel scans the wanted notices |
  | cargo | 📦 Kestrel looks over a cargo manifest |

  `visibleLine` returns that line (names escaped, no italics). `channelPoster`
  sends a glance with `sendNarration(channel, db, **line**, { remember: false })`.
  `sendQuietLine` goes.
- **The look notice** ("Vael notices Kestrel watching", from `/look` and `/do`)
  becomes "👁️ Vael notices Kestrel watching" (`noticeLine`, names escaped), sent
  the same way. `/do`'s notice is marked quiet like a glance.
- **A question in the channel** (`runReactionPrompt`: a trade offer to another
  player, and other reaction questions) is a card. The asked player is
  mentioned above it, the only one pinged, and the reactions stay on the card.
  `PromptPayload` gains `embeds`.

## What stays

- The 10-minute limit per act and place.
- Never pinged.
- Glances and notices aren't kept in story memory. The `/look` notice was kept
  before; now it isn't, like the rest.
- No talk familiarity from them.
- Boards (roster, departures, weather), the orientation welcome, the mod feed,
  error reports, private replies and players' reposted messages stay as they
  are.

**Docs:** both unified docs, the user guide's visible-acts paragraph and
`tests.md` (a section).

## Review follow-up (2026-12-30)

The review found that a question existed only inside its card, so it could
arrive with nothing to read: where the bot lacks Embed Links (Discord drops the
card silently), or for a player with embeds off. The user chose: "question in
the text, choices in the card".

- **Questions:** the question goes in the text, mentioning the player. The card
  holds the numbered rows (the page line in italics) or "👍 Yes · 👎 No".
  Without Embed Links, the whole question is sent as text.
- **Other fixes:**
  - a failed trade's result is a card;
  - the weather narrator reads the name as typed, and only the posted line is
    escaped;
  - a custom emoji is left whole;
  - a narrated gift line escapes its names;
  - the paid harnesses don't keep glances;
  - stale tests.md steps, docs and comments are fixed.
- **Unchanged:** the button version of a question to another player keeps its
  question in the text and its choices on the buttons. That already fits.

## Second review follow-up (2026-12-30)

The user: "fix them, including the story memory one".

- **Weather icon:** a GM's emoji is shortened again when very long.
- **Custom emoji:** each one is left whole, even beside other emoji.
- **Weather narrator:** no longer given the emoji.
- **Failed trade:** the public card says "The trade between X and Y fell
  through.", and the reason goes only to the offerer.
- **Guide wording:** fixed.
- **Story memory:** keeps names as typed. `sceneLineText` drops the escapes,
  for every narrated line.
- **Tests:** cover a page turned with no card, and narration on with no
  narrator.

## Third review follow-up (2026-12-30)

The user: "fix them all, including the old memory one".

- **Weather icon:** a custom emoji counts as one unit and is kept whole or
  left out, never cut.
- **Story memory text:** the italics come off only around the whole line, and
  a name ending in "\" is handled.
- **Story memory saved before:** unescaped once, through `user_version` 1.
  This is a migration rather than unescaping on every read, so a name that
  really contains a backslash isn't unescaped twice. Player lines and GM notes
  are left alone.
- **Narrator lines:** every character's name in them is escaped
  (`namesInNarration`), for movement, weather, gift and `/do` lines.
- **Reported lines:** a reported line with an escaped name is still matched to
  what the narrator wrote.
- **Condition limits:** `/gm condition add` caps the name and emoji at 100
  characters each.
- **Docs and tests.md:** stale lines fixed, and better manual steps.

## Fourth review follow-up (2026-12-30)

The user: "fix them all".

- **Escaping:** `escapeNamesIn` reads each existing escape pair first and keeps
  it, so a line the game escaped is never escaped twice. This was a regression
  for a character named `\`.
- **`/do` narration:** a narrated `/do` line escapes the names it had to keep
  (`DoResult.keep`).
- **The one-time migration:**
  - it checks the version again inside an immediate transaction;
  - a failure is warned and retried at the next open, and the world still opens;
  - it covers every world line, a GM's included, because world lines aren't
    marked by author. The docs now say so.
- **Weather icon:** counts graphemes and caps at 120 characters, which covers
  emoji saved before the length cap.
- **`/ai story show`:** escapes character names.
- **Housekeeping:** stale docs and a comment, import order, more tests.

## Fifth review follow-up (2026-12-30)

The user: "fix them all".

- **Escape by where the text came from:**
  - every `/do` plain line is written with `plainLine` (a template that
    escapes each value put in), roleplay summaries included;
  - `channelPoster` escapes only the narrator's line, which comes with `keep`;
  - `escapeNamesIn` takes raw text only and is back to its lookbehind. This
    removes the fourth round's escape-pair rule, which broke names ending in
    `\` and names starting with `\` plus a markdown character.
- **`/ai story show`:** shows notes and world lines through `plainName`.
- **The one-time migration:**
  - a retry stops where the first try did, using a cutoff saved before the
    transaction and cleared when done;
  - its warning names the database file.
- **Tests and docs:**
  - tests now cover the inner version check and every `fallbackLine`, the
    latter with a source check;
  - the `tests.md` step says when the plain line posts;
  - the docs give the by-source rule.

## Sixth review follow-up (2026-12-31)

The user: "fix them all, including the clean-up gaps".

- **Escaping in three more places:** the trade question in `/do` and in
  `/trade`, and the shuttle's departure line.
- **`/ai story show`:** fits its room by whole points (`fitLines`), keeping
  the heading and the world line. `/ai story edit` leaves room for its hint.
- **Plain-line check:** the `fallbackLine` source check is exact.
- **`/do` posting:** `performDo` passes `keep` only for stage `narrated`.
- **The escaper:** `escapeNamesIn` looks for each name both as typed and as
  escaped, and keeps the escaped form. This replaces the lookbehind.
- **The clean-up:** story memory saves nothing new until the clean-up has run
  (`storyMemoryReady`). No line is kept, no fold runs, and no GM edit is
  saved. This replaces the saved cutoff, along with that cutoff's two gaps.
- **Nits:** the doubled JSDoc, and a doc line about which game lines use
  `plainLine`.

## Seventh review follow-up (2026-12-31)

The user: "fix them all".

- **Docs:** the guide, both unified docs and the code comment say what the
  pause holds back: the narrator's own lines, its notes and GM edits. Players'
  posts are still kept.
- **The pause:** a waiting world retries the clean-up on its own, at most
  every 5 minutes (`storyMemoryReady`), and `/ai status` shows a warning line.
  `/ai story edit` has its own message (`storyEditRefusal`), with a test.
- **The escaper:** `escapeNamesIn` also recognises a name the narrator escaped
  only at its start, and its comment now says how ties and overlaps are read.
- **Tests:**
  - the doFlow switch test that guarded nothing is removed;
    `doFlowKeep.test.ts` guards the switch;
  - the `fallbackLine` source check ignores comments.
- **`/ai story show`:** `fitLines` shows the start of a point too big for its
  room (`cutEscaped`) and never goes past the room.
- **Leftovers:**
  - the clean-up removes the setting an older build may have left;
  - a comment says later migrations raising `user_version` must run after
    the clean-up.
