# The narrator never in the scene; cards without a name — 2026-12-17

The user reported two things:

1. "I am sometimes getting first person narrative from the narrator — this is
   bad. 'I note his unexpected joy'. The narrator should not ever read in first
   person."
2. "Don't include the narrators name in the placard, it's unnecessary."

## First person

The live AI log, entry 21, is a `/do` narration that ended: "I note his
unexpected joy with quiet curiosity—another organic moment to record." The
`/do` prompt asked for third person, but two things invited this:

- the persona: "curious about the organics you observe and record";
- the default style line: "Let your own quiet interest in the organics show".

Nothing checked for it.

- **Prompts.** `SELF_RULE` goes in both prompts: never in the scene, no I, me,
  my, we, us or our in the narrator's own words, curiosity shown only in what
  the narration notices. The `/do` style line now says "a quiet interest …
  shown in what you notice".
- **Check, English only.** `narratorFirstPerson` looks for those words outside
  double-quoted speech, skipping names. It ignores "mine" (the game has mines),
  an all-caps US or ME, and a hyphenated Unit-I.
- **Line narration.** It's rejected as `first person ("I")` and retried once,
  with a note, like a missing name.
- **`/do` narration** (2–3 sentences):
  - The sentences where the narrator speaks as itself are dropped, and every
    later check reads what's left.
  - If nothing is left, or a required name went with them, the plain line is
    posted.
  - The live case keeps its first two sentences.

## Cards

The card's author line (the narrator's name) is gone. The lavender bar marks
the card as narration, and the bot posting it already bears the name. The
signed fallback line, used where the bot can't embed, is unchanged.
