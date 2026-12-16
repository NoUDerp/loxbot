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
