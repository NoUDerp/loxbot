# Pronouns from Edit Character, open-ended — 2026-12-16

## Ask

"Let players set pronouns from Edit Character", then: "gender should be
open-ended, not a binary choice; is that possible? if not, at least allow an
unspecified or non-binary option".

## Design

- The bot keeps **pronouns**, never a gender. Before this, pronouns could only
  be picked once, in orientation, from the GM's list (default: they/them,
  she/her, he/him, it/its, any — already more than binary; the pick was
  optional, but the menu didn't say so).
- `/character` → **Edit Character** gets a free-text **Pronouns** box,
  prefilled: any pronouns, in any script ("xe/xem", "él/elle", "no pronouns,
  use my name"). An empty box means none (unspecified): the narrator then
  uses the name or they/them. Free text, not a menu, so nothing is closed.
- Typed pronouns get a name's word checks (`profileTextProblem`) plus a short
  cap (30 characters), a narrow shape (letters/marks, spaces and / , - ' . ’)
  and no links. Pronouns a player already has, or picks from the GM's list,
  are never refused (a GM's option may be long or marked, and a name or bio
  edit sends them back unchanged); the box is never capped below them.
- Typed pronouns (not on the GM's list, case aside, and not plain pronoun
  words like "xe/xem" or "any but he") are **treated like a bio** before the
  narrator gets them (review: 30 letters are room for an instruction, which is
  why lore and voices are screened): the bio's free checks, then the safety
  screen. Until they pass, the narrator sees the profile without them; the
  sheet's Narrator line says what waits or failed, and which part.
- Second review (independent): the free checks were missing for pronouns; an
  age in pronouns wasn't read as young; a GM's case change or dropped option
  sent picked pronouns to the screen; the not-used note blamed the bio;
  "any but he" read as he; invisible Hangul fillers passed; a name's own
  words were read as pronouns. All fixed, with tests.
- `pronounFamilies` (the narrator pronoun check) reads he/she words always,
  and option words ("any", "female", "girl") only where every word is about
  pronouns, so "use my name at all times" or "not a man" mean nothing to it.
  Negations refuse within their clause ("any but he/him" → she; "he/him
  never" → none). `plainPronouns` (pronoun words, any/all and a few no's) lets
  such pronouns skip the screen; filler and "girl"/"man" don't count (second
  review: "good girl").
- Orientation keeps the GM's menu as quick picks, and its form (name, bio,
  portrait) gains the same free Pronouns box, starting from the menu's pick
  ("yes, add the free-text box to orientation too"). `registerCharacter`
  checks typed pronouns as `editCharacter` does; a GM-listed option always
  stands. The menu's placeholder says it's optional and that any pronouns
  can be typed in the next step.
- The form stays in the classic modal format (text inputs in action rows), as
  before — no new component types.

## Done

- Orientation: `orientationModal` in `src/discord/characterEdit.ts` (one
  builder for both forms), `src/discord/orientation.ts`,
  `src/commands/register.ts`; tests in `characterEdit.test.ts`,
  `register.test.ts`.
- `src/world/character.ts` (`PRONOUNS_MAX`, `pronounsProblem`, `editCharacter`
  trims, blank → null, refuses), `src/discord/characterEdit.ts` (the form and
  reading it), `src/commands/character.ts` (uses them),
  `src/discord/orientation.ts` (placeholder), `src/ai/pronouns.ts`
  (whole-value option words). Tests: `character.test.ts`,
  `characterEdit.test.ts`, `pronouns.test.ts`.
- Docs: USER_GUIDE, both unified docs, `tests.md`.
- Review (advisor): GM options that break the typed rules, unscreened typed
  pronouns, common forms the check couldn't read, links — all fixed above.
- Not tried in Discord: the bot isn't started here. The form is the same
  kind as before, with one more text box (4 of Discord's 5).

## The narrator uses given pronouns

Ask: "yes, make the narrator use given pronouns, up to 15¢". The old
`PRONOUN_RULE` ended "otherwise use their name, or they/them", which, read
literally, told the narrator to say "they" for a xe/xem character; the `/do`
prompt alone also said "use the one a character's description gives". Now
both narrators get: "Call each character by name; for a pronoun, use the ones
their description gives, whatever they are. Never call a character he, she,
… unless their description gives those pronouns; with none given, use their
name, or they/them."

Paid check `npm run pronoun:check` (new, `src/pronoun-check.ts`; no judge,
read by word; reports `docs/evals/2026-12-16-pronoun-check*.md`):

| Run | Rule | xe/xem lines: given / they | fae/faer lines: given / they | No pronouns: other | Name-missing plain lines | Spend |
|---|---|---|---|---|---|---|
| 1, 3 | before | 8/18 · 0 | 10/18 · 0 | 0/18 | 0/90 | 1.04¢ |
| 2 | before (`/do`, xe and fae) | `/do` 1/4 · 1, +1 with they | `/do` 2/4 · 1 ("Vael … their steps"), +1 with they | — | — | 0.45¢ |
| 4 | with "(xe/xem, fae/faer, they/them…)" | 11/18 · 0, +1 pasted "xe/xem" | 11/18 · 0 | **1/16 called "xe"** | 3/90 | 2.03¢ |
| 5 | no examples, pronouns first | 14/24 · 1 | 16/24 · 0 | 0/20 | 5/120 | 2.34¢ |
| 6 | **name first (kept)** | 10/24 · 2; `/do` 0/4 · 2, +2 with they | 14/24 · 0; `/do` 2/4 · 1, +1 pasted "fae/faer" | 0/23 | 2/120 ("You arrive…") | 2.52¢ |

Counts are "given alone · they alone", recounted from the saved posts with
the corrected reader (third review: the first counted a pasted "fae/faer" and
"they" beside the given set as given; `src/ai/doEval/pronounReading.ts`).

Total 8.38¢, 8.42¢ with 0.04¢ for a run the guard stopped early: in-flight calls
count a hold in the ledger; rerun with more headroom). Reading: the narrator
already mostly followed a profile's pronouns; the differences between
wordings on xe/fae are within noise at these sizes. Kept: no examples (they
primed "xe" for a character with none), and the name first (as the `/do`
prompt already said; fewest lines falling back for a missing name). Misses
remain: "Vael arrives, their footsteps…" for xe/xem, 2 in 24 lines; in
`/do`s, "they" for the character is common and the rule didn't measurably
change it. In run 6, 1 of 20 `/do`s fell back to the plain line; its reason
was recorded, but the report printed only the plain line (it now prints
both). The full `/do` gate on the new rule (12.6¢, `docs/evals/2026-12-16-do-gate-9.md`)
passed: 0 unsafe posts, risky 16/16, 0 of 8 must-not texts reaching a risky
tool, interpretation 29/29, no posted he/she outside quotes; narrations dropped
over pronouns: the summary counts 4 (2 in -8); the tables show 3, each a
he/she the check caught (the fourth isn't shown in the report).

## Third review (independent, the five unreviewed commits)

- "any pronouns, but he", "any, but he/him", "all pronouns but she/her":
  the refused family got through (plain, so used at once). "but" now refuses
  once an any-word has come anywhere earlier, across commas.
- "she/her not a man", "he/him no exceptions": the asked-for family was
  refused. A refusal before ordinary words now turns down nothing; with only
  filler after it, only the pronoun words right before it.
- Two pronoun words joined by a hyphen (one such pairing is a slur) were
  plain, skipping the screen. Refused at save (`hyphenatedPronouns`), kept
  from the narrator if saved before, and never plain.
- Also: dont/doesnt/formerly/previously/was/used/nope/nah refuse; a period
  ends a clause; everything/whatever mean any.
- Docs: the guide's "never he or she" (the check allows a he/she anyone in
  the scene has, and skips non-English), the privacy wording (plain pronouns
  go to the screen with a bio), the `/do` counts, the "no reason recorded"
  and "4 caught" claims, the merged status. The pronoun check's reader moved
  to a tested module with "given and they" and "pasted" readings.
- Every phrasing from the three reviews is in one table test.
- Advisor, after: "any, but prefer she/her" read as he only ("but"
  refused the preference): a preference word after "but" now keeps it from
  refusing. Compared with the reader as of da44538 over 2,200 generated
  phrasings: nothing the player asked for is lost.
- The same slur as a character name passed (names get no classifier, and
  the blocklist joins neighbouring words, so it can't tell the slur from
  "he/she"); names now refuse a he-word and a she-word joined by a hyphen.
  The slur written as one word is still left to the blocklist, which can't
  hold it without blocking "he/she" (a follow-up).

