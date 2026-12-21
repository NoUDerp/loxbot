# What changed, at a glance (2026-12-21)

**Ask:** "a summary for each role playing action's mechanical changes - so
people don't have to read the narrative but rather look at a summary of the
mechanical changes, i.e. with emoji, that a transfer of items took place, or
damage occurred, or something was mined, etc... when specific amounts are
visible those are specified ... only present for the mechanical changes that
happen, not just role-playing actions."

**Decisions (the user, 2026-12-21):**
- **Placement:** a bold line on top of the narration card, the story below.
  It is the card text's first line in bold (not an embed title: bold text in a
  card is rendering the bot already relies on; how titles treat escaped names
  is unverified). Hunt and raid results move up there too (from the footer).
- **Scope:** every narrated post about a change: `/do` and `/i`, `/give`
  gifts, arrivals and departures. The law, mining-finished, death and shuttle
  posts already state the change in plain words and stay as they are.
- **Always on:** no setting.

## Rules

- **Only real changes.** Roleplay, a look, a check, a glance: no summary. Nor
  a failed action, even one that posts a line (a refused move).
- **Only what's already public.** The summary says nothing the posted plain
  line, or the facts the narrator was given for that public line, doesn't.
  A credit gift stays "some credits"; mood from eating, fares, fines and a
  successful steal (never posted) stay private.
- **Amounts when visible:** counts always ("1× Ration Bar"), and credits
  where the public line has them (buying, selling, gambling).
- **Code-written:** never the AI's words; names and item names escaped, so
  they show as typed; at most 256 characters, cut only between its " · "
  parts or list items, never after a lone backslash; a name over 80 is shortened.
- **No repetition** *(undone the same day, see the end)*: with narration off or
  failing, the summary stands in for the plain sentence instead of sitting
  above it ("📍 Kestrel arrives" over "*Kestrel arrives.*" would say it twice).
  The plain sentence is still kept as the scene line for the narrator.
- **Not for the narrator:** the summary isn't kept as a scene line, and the
  narrator is never told it.
- **No health in the game:** "damage" is a lost fight (🩸 escaped alive). A
  death posts its own plain line, as now.

## The lines

| Action | Summary |
|---|---|
| Pick up / drop | 📦 Kestrel picks up 2× Ration Bar · 📦 Kestrel drops 1× Hand Lamp |
| Eat / drink | 🍽️ Kestrel eats 1× Ration Bar · 🥤 Kestrel drinks 1× Water Flask |
| Start mining / gathering | ⛏️ Kestrel starts mining Ferrite Ore · 🌿 Kestrel starts gathering Glowcap |
| Hunt won / lost | ⚔️ Kestrel defeats a Rock Mite · 🎒 2× Mite Carapace (or "no loot") · 🩸 Kestrel loses to a Rock Mite · escapes alive |
| Raid won / lost | 🏚️ Kestrel raids the Old Ruin · 🎒 1× Relic · 🩸 Kestrel is driven off from the Old Ruin · escapes alive |
| Buy / sell | 🛒 Kestrel buys 2× Ration Bar · 12 credits · 💰 Kestrel sells 4× Ferrite Ore · 20 credits |
| Gamble | 🎲 Kestrel bets 10 credits on a dice roll · rolls 6 · wins 47 credits |
| Give item | 🎁 Kestrel → Vael · 2× Ration Bar |
| Give credits | 💳 Kestrel → Vael · some credits |
| Trade | 🔄 Kestrel ⇄ Vael · 2× Ferrite Ore for 1× Data Shard |
| Loot | 🪦 Kestrel takes 1× Sword from the remains of Doran (💀 already marks a death) |
| Craft | 🛠️ Kestrel crafts 1× Lamp Kit · uses 2× Ferrite Ore + 1× Glass |
| Depart | 🧭 Kestrel → Abrogate Mine · 🚀 Kestrel → Abrogate Mine · by ship |
| Arrive | 📍 Kestrel arrives |

`/hunt` and `/pillage` reply privately; their reply gets the same bold line
on top (instead of the small footer) so it reads the same.

## Code

- `src/lib/changeSummary.ts`: the builders, pure, escaping and capping.
- `sendNarration(channel, db, text, { summary, summaryOnly })` (`aiIdentity.ts`):
  `**summary**` as the card's first line (alone when `summaryOnly`, the plain
  line standing in); without embeds, the same above the signed line. Scene
  lines keep the story or plain line only.
- `/do`: `DoOutcome.summary` (replaces `subtext`), `DoResult.summary`,
  `DoFlowDeps.post(…, summary)`.
- `/give`: `postGift` builds it. Movement: `NarrationHint.summary`, set by
  `movement.ts` for departures and arrivals (and `/gm player move`), posted
  by `movementDeps.announce`.

## Tests

Each builder; the card's title and the no-embed line; scene lines without
the summary; every `/do` action's outcome (and none for roleplay, looks,
checks, failures); `/give` both kinds; departures and arrivals; `/hunt`'s
private reply. No paid check: nothing the AI reads changes.

**Notes for the report:** buy and sell totals become always visible (today
only the narrator is told them and may leave them out). `/hunt` and
`/pillage` are private replies, not posts others see (the scope question said
otherwise); making them public is a separate choice. The mining-finished post
(the user's "something was mined" example) is a plain line this plan leaves
as is; it could get the same ⛏️ lead. Manual checks: `tests.md` §47.

## Built (2026-12-21)

As planned, with these details settled while building:
- `/do` needs narration on, so its bold line stands alone only when the
  story fails a check; `/give` and travel also when narration is off.
- `narrationFor` strips the summary from the hint before the narrator's
  request is built, and a test checks it never reaches it.
- Lists (loot, craft inputs) are cut after an item with "…"; other parts are
  kept whole or left out.
- `/hunt` and `/pillage`: the static reply ("You best the …! Loot: …") is
  unchanged when there's no story, as it already says it.

## Checks and review (2026-12-21)

25 deliberate breakages, all caught, before the review. A separate review
agent found no privacy leak and no wrong total. Fixed from its findings:
- `/hunt`'s and `/pillage`'s private reply could cut a long loot list the
  player sees nowhere else: it now has room for 1,500 characters.
- A recipe with only inputs or only outputs left a dangling part.
- 🚶 on a paid ride was wrong: 🧭 for both, since the plain line never said how.
- A name over 80 characters is shortened, so the count, total or owner after
  it isn't lost; a line break in a name can't start a line of its own.
- `plainName` left some of a run of asterisks bare, which could end the bold.
- "nothing of value" became "no loot": loot that didn't fit is discarded.
- Nothing makes a card footer any more, so that code is gone.
- Wrong or stale lines in the guide, the rule documents and `tests.md`.

Always public now, where before only the narrator was told and could leave it
out: buy and sell totals, the dice roll, and what a craft used.

Older problems it found, left alone (not part of this change):
- A refused paid ride told the narrator why, fare included ("You cannot
  afford the fare (777)."), so a posted story could name the fare. *Fixed
  the same day on `fix/do-fare-private`: the narrator gets "the ride doesn't
  work out", the player the real reason.*
- 🚩 on a narrated arrival of a character with "*" or "_" in the name reads as
  "a bot message", as the posted text has the name escaped.
- Loot that doesn't fit in the pack is discarded without telling the player.
- A refused paid ride ended a mining session, without saying so. *Fixed the
  same day on `fix/refused-move-mining`: `beginTransit` ends it only once
  nothing can refuse the move.*
- `/do` and `/give` stories don't escape names (the bold line does).
- A 1-credit coin-flip win pays 0.

## The plain sentence is back (2026-12-21, `fix/plain-line-back`)

**Ask:** the user saw a live gift posted as only its bold "some credits" line:
"where did the roleplaying go with that? the short message about handing off
the credits?"

**Cause:** the narrator's story was dropped because it never named the giver
(every story must name those involved), and "No repetition" above had made the
bold line replace the plain sentence that used to stand in. 2 of the 40 `/do`
stories in the log had been dropped, the other for mentioning credits in a
roleplay.

**Change:** `summaryOnly` is gone. The plain sentence is always posted under
the bold line when there's no story: `/do`, `/give`, arrivals and departures.

**Offered, not taken:** posting a story that leaves out a name when the bold
line above it already says who. Such a story is still dropped.
