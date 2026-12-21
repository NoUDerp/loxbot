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

**Not changed:** the AI's narrated lines (the narrator writes names its own
way, as for `/do` and gifts); other unhinted lines such as an apprehension
("apprehends the wanted …"); place names come from channel and category
names and are escaped in these lines too, which changes nothing for ordinary
names.
