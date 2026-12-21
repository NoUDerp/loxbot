# Names in arrival and departure lines are escaped (2026-12-21)

**Ask:** "make arrival and departure lines escape names too".

**Why:** the plain arrival and departure lines put the character's name in as
typed, so a "*" or "_" in a name turned into formatting. `/do`, look and gift
lines already escaped names (`plainName`).

**Change:**
- `plainName` moved to `src/lib/plainName.ts` (re-exported from
  `src/ai/do/visible.ts`), so world code can use it.
- `NarrationHint.plain?`: the line to post when it isn't narrated, with names
  escaped. The movement deps' `announce` posts it in place of the canonical;
  the narrator still reads the canonical, names as typed.
- `movement.ts` writes both versions of each departure and arrival line;
  `arrivalLine` is shared with `/gm player move`.
- The shuttle arrival line ("A shuttle arrives, carrying …"), never narrated,
  escapes passengers' names where it's written.

- Narrated arrival and departure lines: narration is on by default and the
  narrator must keep the name as typed, so most of these lines are the AI's.
  At posting, inside the line's italics, each kept name with markdown in it is
  escaped (`escapeNamesIn`), unless a "\" already precedes it. The AI's input
  is unchanged, so no paid check.

**Not changed:** narrated `/do` and gift lines (the same fix would apply, for
every narrated kind); the apprehension line ("apprehends the wanted …"),
which posts the name as typed. Accusations use mentions, not names. Place
names come from channel and category names and are escaped in these lines
too, which changes nothing for ordinary names.
