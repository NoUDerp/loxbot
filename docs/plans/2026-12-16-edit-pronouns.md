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
- Typed pronouns reach the narrator's prompt the way a name does, so they get
  a name's checks (`profileTextProblem`) plus a short cap (30 characters) and a
  narrow shape: letters/marks, spaces and / , - ' . ’ — no links, mentions,
  colons or tags. With a bio, a change re-screens the profile (its line,
  pronouns included, is what the classifiers fingerprint); without one, the
  traits line is used as it is, like a name.
- `pronounFamilies` (the narrator pronoun check) reads GM option words like
  "any" or "female" only as the whole value, so typed text like "use my name
  at all times" or "not a man" means nothing to it.
- Orientation keeps the GM's menu; its placeholder now says it's optional and
  that any pronouns can be typed later.
- The form stays in the classic modal format (text inputs in action rows), as
  before — no new component types.

## Done

- `src/world/character.ts` (`PRONOUNS_MAX`, `pronounsProblem`, `editCharacter`
  trims, blank → null, refuses), `src/discord/characterEdit.ts` (the form and
  reading it), `src/commands/character.ts` (uses them),
  `src/discord/orientation.ts` (placeholder), `src/ai/pronouns.ts`
  (whole-value option words). Tests: `character.test.ts`,
  `characterEdit.test.ts`, `pronouns.test.ts`.
- Docs: USER_GUIDE, both unified docs, `tests.md`.
- Not tried in Discord: the bot isn't started here. The form is the same
  kind as before, with one more text box (4 of Discord's 5).
