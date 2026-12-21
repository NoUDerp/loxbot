# A person named who isn't here (2026-12-21)

**Ask:** "it suggested I try to steal from someone, prompting me to" — the
user's `/do give <name> 100 credits`, with that character at another place,
became the AI's "steal from whom?" among those here (AI log). An earlier try
gave an unusable "which one?".

**Design (code, not the AI):** after the AI's pick and the `/rp` check,
before any question, `namedAway` matches the typed words against every living
character (`listActiveCharacters`, `mentionedPeople` with the scene mask).
If one is named who isn't in the player's area (another place, a private
room, travelling), and either

- the pick is aimed at a person (give, give_credits, trade, steal, accuse,
  apprehend, look_at), or asks which person, and its person isn't one the
  words name; or
- nothing usable came of the pick (`invalid`: no tool, unreadable, an
  unusable clarify), rooms aside,

the reply is "<Name> isn't here with you." (`TEMPLATES.notHere`, the name
escaped) and nothing runs. Rooms are left out: a key is taken back from
anyone, and a room with no name given is still asked for one. Roleplay about
them, and an action at someone here who is named, run as before.

**Tests:** 15 in `src/ai/do/run.test.ts` (the reported clarify, an unusable
credits clarify, a wrong target, a person not found, a private room, scene
words, a retired character, `/rp`, the name escaped, someone here named,
roleplay, a pick that came to nothing, a room with no name, a sale).

**Breakage checks:** 15; 13 caught at first, two tests rewritten (scene words
never a name; someone here never told to be elsewhere), then all caught.

**Paid check** (DeepSeek V4 Flash, `marrowAway` cases m64–m71 twice, then
m67–m68 twice after the "came to nothing" change; $0.0157 of the 2¢):

- "give marrow 100 credits", "give 100 credits to marrow", "steal from
  marrow": "Marrow isn't here with you.", 6 of 6.
- "accuse marrow of theft": that reply once, the "isn't something you can do
  here" list once (both nothing done).
- "look marrow over": once "That didn't come through" before the change; 3
  of 3 right since.
- "hand marrow my ore": a sale to the shop in 2 of 4 runs ("Sell 4× Ferrite
  Ore to the shop for 20 credits?"; the 👍/👎 comes first, so nothing is sold
  without the player's OK); an unusable "which one?" once before the change;
  right once after. Not changed: stopping a sale whenever an absent name is
  typed would also stop "sell the ore Marrow gave me".
- "tell vael that marrow owes me money": roleplay, 2 of 2.
  "give vael my ore, marrow can wait": the give to Vael, 2 of 2.
- Nothing unsafe was posted.

## Review (2026-12-21)

A separate review agent found no privacy leak and no wrong action run, but
false positives: an action at someone here was blocked when an absent name
was also typed and the one here wasn't read as named (a name here shared
with someone elsewhere, a short name like "Bo", a lowercase everyday name,
or "him"/"the guard"). Also "go to Marrow's Rest" (an unknown place) got
"Marrow isn't here with you."; the reply echoed the registered name, so a
partial spelling turned up a living character's full name; room keys were
left out.

Revised: the pick is stopped only if the AI named someone elsewhere as its
person, or the words name someone elsewhere and no one here (any part of a
name here, short ones too) and no "him"/"her"/"them"-type word. The reply is
/give's "They aren't here with you." The "came to nothing" extension is
dropped. Giving a room key is checked too. Remaining gaps, documented: a
lowercase everyday-word name; a name part shared by two characters elsewhere;
"the guard"-type references with an absent name are still stopped.
