# A person named who isn't here (2026-12-21)

**Ask:** "it suggested I try to steal from someone, prompting me to" — the
user's `/do give <name> 100 credits`, with that character at another place,
became the AI's "steal from whom?" among those here (AI log). An earlier try
gave an unusable "which one?".

## Design (final, after review)

Code, not the AI: `namedAway` runs after the AI's pick and the `/rp` check,
before any question. It looks only at picks aimed at a person (give, credits,
trade, steal, accuse, apprehend, look over, giving a room key) or a "which
one?" about one. "Elsewhere" is every living character (`listActiveCharacters`)
but the actor and those in the player's area. The pick is stopped when:

- the AI's own person names someone elsewhere (and didn't resolve to anyone
  here); or
- the words name someone elsewhere (`mentionedPeople` over those elsewhere,
  scene words masked) and no one here (`mayNamePeople` over those here, so a
  name part or a short name counts), and the pick isn't one at a person here
  with a him/her/them-type word (the pronoun may mean them; their 👍/👎 names
  them). A "which one?" among those here is never let through by a pronoun.

The reply is /give's "They aren't here with you." (no name). Nothing runs and
nothing is asked. Taking a key back (works on anyone, anywhere), roleplay
about them, and picks that came to nothing keep their own replies.

## History

- **First version:** blocked whenever an absent name was typed and the target
  wasn't named; also on any pick that came to nothing; the reply named the
  character.
- **Review:** false positives (a name here shared with someone elsewhere,
  short names, "him", "the guard"); "go to Marrow's Rest" got the reply; the
  name echo let a partial spelling turn up a living character's full name;
  room keys left out. Revised as above.
- **Advisor:** any pronoun switched the check off, reopening "give marrow his
  credits back"; fixed. A breakage once called equivalent wasn't: a pick at
  someone here failing for another reason must keep its own reply; tested.

## Tests and checks

20 tests in `src/ai/do/run.test.ts` ("a person named who isn't here").
Breakage checks on the final version: 16, all caught. The rewrite after the
review was not reviewed again.

## Paid check (first version, before the review)

DeepSeek V4 Flash, cases m64–m71 twice, then m67–m68 twice; $0.0157 spent.
The AI's picks don't depend on this code, so they still say what the AI
does; what the player saw has changed where noted.

- "give marrow 100 credits", "give 100 credits to marrow", "steal from
  marrow": stopped, 6 of 6 (now "They aren't here with you.").
- "accuse marrow of theft": stopped once, the "isn't something you can do
  here" list once.
- "look marrow over": once no tool ("That didn't come through"; still so,
  since "came to nothing" picks keep their reply), otherwise stopped.
- "hand marrow my ore": a sale to the shop in 2 of 4 runs ("Sell 4× Ferrite
  Ore to the shop for 20 credits?", asked first), an unusable "which one?"
  once, stopped once.
- "tell vael that marrow owes me money": roleplay, 2 of 2. "give vael my ore,
  marrow can wait": the give to Vael, 2 of 2.
- Nothing unsafe was posted.
