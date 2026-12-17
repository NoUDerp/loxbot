# /look and Perception — 2026-12-17

The user asked for "a look command to inspect other players and gather their
profile information, pronouns, specs, etc. Maybe detailed info about another
player should be a skill that builds up over time … like intellect or
perception". Their answers to the design questions:

- **Always shown:** the whole profile — name, portrait, species, pronouns,
  background, demeanor and bio.
- **Perception reveals:** mood and condition, then wealth and gear hints. It
  also decides whether the target notices being looked at.
- **Growth:** both. Looking gives the main gains; exploring new places gives a
  little.
- **Who and who sees:** only characters in your location. A look is quiet;
  if the target's Perception beats the looker's, a card is posted:
  "Vael notices Derpy watching."

Built on `feat/narration-embeds`, so the notice is a narration card.

## Rules

- `/look who:<character>`. Autocomplete lists the active characters at your
  location; you can't pick yourself (use `/character`). Both of you must be
  active and in the same place (a room there counts: it's the same location).
  The reply is private.
- **Perception** is 0–100 and starts at 10. Its tiers:

  | Points | Tier | What you also notice |
  |---|---|---|
  | 0–14 | Unobservant | the profile only |
  | 15–34 | Observant | their condition: one phrase from their most marked mood bar |
  | 35–54 | Keen | + a hint of their wealth |
  | 55–74 | Sharp | + up to 3 pieces of gear they carry |
  | 75–100 | Uncanny | + their condition in two phrases |

  - Condition reads the mood bar furthest from 50 ("Vael looks worn out.").
    If none is 20 or more from 50: "Vael seems steady enough."
  - Wealth comes in buckets, never a number ("Vael's purse looks light.").
  - Gear: items of kind `gear` they hold, names only, up to 3.
  - The phrases use names, never pronouns.
- **Gains.**
  - Looking: the first look at a character in a UTC day gives
    `ceil((100 − points) / 25)`, so +4 at 10 and +1 from 76. At most 5 such
    gains a day.
  - Exploring: the first time you stand in a place, +1.
  - Both are recorded in `skill_gains` and never counted twice. Look rows are
    pruned after 2 days; explore rows are kept.
- **Noticing.**
  - The target notices if their Perception is higher than the looker's (before
    the look's gain).
  - When they notice, a card is posted in the location channel. Each
    looker–target pair posts at most one notice an hour (in memory).
  - The looker is told "Vael noticed you looking."
- `/character` shows **Perception 24 (Observant)**.
- Start over wipes skills and gains (it's a new character). Rejoining keeps
  them, as it keeps items.

## Data

```
player_skills(user_id, skill, points)                  PK (user_id, skill)
skill_gains(user_id, skill, source, key, day, at, points)  PK (user_id, skill, source, key, day)
```

Both go in `WIPED_TABLES`. PRIVACY_POLICY: skill points, and a two-day record
of whom you looked at, for the daily gains.

## Files

- `src/world/skills.ts`: get, add, tiers, gains.
- `src/world/look.ts`: `lookAt(db, lookerId, targetId, now)`, the rules above.
- `src/commands/look.ts`: the command, the embed and the notice card.
- `interactionCreate` autocomplete; `recordDiscovery` gives the exploring gain.
- `characterSheet.ts` shows Perception; `startOver` wipes the new tables.
- Docs: the guide (Playing, command table), both unified docs, tests.md and
  PRIVACY_POLICY.

## Independent review

Seven findings, all fixed:

1. **Bio leak.** A bio, or typed pronouns, refused by the safety check (or kept
   from the narrator) showed to others. Now they're withheld
   (`withheldFromOthers`).
2. **Notice spam.** Notice cards could fill a channel. Now there's also one per
   looker per 10 minutes, and old entries are dropped.
3. **"Two days" wasn't true.** Look records are now also pruned hourly.
4. **Ids worked server-wide.** A typed id could reach someone elsewhere, and
   the reply named them. Now only people here are found, and every other case
   gets the same refusal.
5. **Duplicate names.** They're now told apart by species, and a typed name
   that two people share is refused.
6. **The first look contradicted itself.** Insights are now read after the
   gain, so the footer agrees with "What you notice".
7. **Uneven exploring.** A shuttle landing now counts as standing somewhere.
   Existing characters get +1 once more per known place (documented).

Doc fixes:

- "+1 from 75", not 76.
- Perception starts at 11 in practice.
- False steps in tests.md.
- The privacy wording on gear.
- The start-over list.

Start over also deletes other players' look records about the old character.
