# `/accuse` and `/apprehend` follow the room (2026-12-20)

**Ask:** "make /accuse and /apprehend follow the room too". This follows
`2026-12-20-room-give-trade-steal.md`.

## Design

- **The rule, in the world layer.** `accuse` and `apprehend` (`src/world/law.ts`)
  also require `sameArea`, after the same-place check. A target in another area
  gets the same words as one at another place: "They are not here." That
  happens before the cooldown, the accusation record, `markWanted` or the
  kill, so a refused attempt records nothing. `/do`'s accuse and apprehend use
  the same rules. They already refuse someone not `sameArea`
  (`PERSON_ACTIONS`), so this is a backstop there.
- **A room's thread the player can't be in:** both commands refuse it, as the
  other room commands do ("<reason> Nothing was done.").
- **Where you are:** the router's `noteWhereActed` decides it before the
  command, as for `/give`.

**Unchanged:**
- **Announcements:** `/accuse` posts in the channel it was typed in (its
  follow-up), so in a room's thread for a room accusation. `/do`'s accuse and
  every apprehension announce in the place's channel, as before.
- **The corpse** of someone apprehended in a room lies on the place's ground.
- **`/room key`** stays place-wide.

No AI-read text changes, so no paid check.

## Tasks

1. Tests (`src/world/lawArea.test.ts`): each rule for the same room, both in
   the main area, room → main area, and room → room. A refused accuse leaves
   no cooldown and no wanted; a refused apprehend kills no one.
2. Command tests (`src/commands/accuseApprehend.test.ts`): the thread refusal,
   cross-area refusal, a same-room success, and through the router.
3. The rule and the command guards.
4. Docs: the user guide, both unified docs (§17, §19) and `tests.md` §38.
5. Review, breakage checks, all checks.

## Outcome (2026-12-20)

Merged on request before the independent review finished. That review found
nothing serious. Its points were fixed on `fix/room-accuse-followups`:
- **`/do`'s accusation in a room** was announced in the place's channel. That
  showed the main area who was together, and contradicted the user guide.
  `DoHooks.accused` now takes the channel, and `/do` passes `scene.channelId`,
  so it posts in the room's thread like `/accuse`. The mod feed still names
  the place.
- **Docs:** the code doc's "the law's announcements go to the place's
  channel" now states the accusation exception. `tests.md` §38 had steps that
  contradicted each other (a second accusation within the cooldown), and is
  rewritten.
- **Tests:**
  - `/accuse`'s announcement is its follow-up.
  - An apprehension names the place, and the corpse lies there.
  - `/accuse` through the router, typed in the room's thread.
  - A stale record, after a key is taken, counts as the main area.
  - `/do`'s accusation in a room goes to the thread.

Breakage checks before the merge: 4 of 4 caught.
