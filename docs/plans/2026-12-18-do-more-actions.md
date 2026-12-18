# More player actions through `/do` (2026-12-18)

## Request

The user: "lets get loot and craft mapped, and charter, and room, inventory,
balance, map, weather, and wanted. and the ability to edit your profile".
`/play rest|socialize|game` stays out ("/do already manages that well").

Decisions (asked 2026-12-18):
- **Profile:** the editor only. `/do` never changes the sheet itself; asked
  to, its reply *is* the `/profile` editor (species, origin and demeanor menus
  and the form button), so the player edits there without another command.
- **Narration:** looting and crafting are both narrated, like other actions
  (the commands themselves stay private).
- **Scope:** `/pillage` and `/payfine` are added too.
- **Paid check:** up to $0.10 for the interpreter's routing on the new cases and
  a re-run of the existing ones.

## Design

Every new action runs the same game function as its command, revalidated
there; names the model may pick are enums from live state; the model's words
are never shown. A tool whose list would be empty is left out.

| Tool | Offered when | Arguments | Confirmed | Public line |
|---|---|---|---|---|
| `check` | always | `what`: inventory, credits, map, weather, wanted | no | none (private) |
| `loot` | remains with something in them here | `remains` (enum), `item` (enum, optional), `quantity`, `manner` | no | narrated |
| `craft` | a recipe can be made here | `recipe` (enum), `manner` | yes: inputs and outputs | narrated |
| `pillage` | a ruin here | `ruin` (enum), `manner` | no (as hunt) | narrated |
| `pay_fine` | the player is wanted | none | yes, when a fine settles it and they can afford it: the live fine and balance | none (private) |
| `charter` | at a starport, owning a ship | `destination` (enum), `ship` (enum, when more than one) | yes: fuel and time | the movement system's own lines |
| `room` | always (create), or own/enterable rooms | `action`, `name` (create), `room` (enter), `person` (key, revoke) | create (its name), key, disband | none (private) |
| `edit_profile` | always (as before) | none | no | none: the reply is the editor |

Details:
- **check:** the commands' own text (builders moved to `src/world/playerInfo.ts`
  and shared). The map can be longer than one message: `DoOutcome.more`
  carries the extra parts, sent as private follow-ups.
- **loot:** each remains labelled "remains of <name>" ("your own remains" for
  the player's; duplicates numbered). No item named: asked privately, as
  `/loot` asks. Facts name the dead character; they are not in the scene, so
  no profile or pronoun is given for them, and a narration calling them he or
  she falls back to the plain line (the existing pronoun check).
- **craft:** one craft per `/do`, as `/craft`. Missing inputs: no question,
  the game's reason. Clarifiable.
- **pillage:** `resolveEncounter(…, 'ruin', …)`; death as hunt. Clarifiable.
- **pay_fine:** after `payFine`, the wanted role and mod feed through a new
  hook shared with `/payfine` (`afterPayFine`).
- **charter:** destinations from `charterableDestinations`; more than one ship
  and none named: asked privately. "Fly to X" without their own ship stays a
  shuttle seat; the interpreter prompt says which is which.
- **room:** `src/discord/roomFlow.ts` split into client-level functions returning
  the reply, used by `/room` and by a new `DoHooks.room`. A new room's name must
  appear word for word in what the player typed; the player's own words are
  saved, not the model's. Key: someone here; revoke: a current key holder.
- **edit_profile:** `/profile`'s menu loop moved to `src/discord/profileEditor.ts`.
  `/do` returns `profileEditor`, and the command opens the editor on its reply
  *after* the `/do` gate is released (the gate holds a per-player lock), open
  for 10 minutes or until the interaction token's 15 minutes run short.
- Audit (`describe`) gets a case per new kind (names, never ids).

## Tasks

1. `check` + follow-up parts plumbing (`DoResult`, `doFlow`, `doRetry`).
2. `loot`, `craft`, `pillage` (scene, tools, execute, confirmation, clarify).
3. `pay_fine` (hook shared with `/payfine`).
4. `charter`.
5. `room` (roomFlow split, hook).
6. `edit_profile` opens the editor.
7. Interpreter prompt precedence; do-gate cases; paid check.
8. Docs: both unified docs, tests.md, USER_GUIDE, this plan's results.

## Risks

- Routing: seven new tools change the interpreter's choices for old requests
  too (a glance at one's pockets as a gesture versus `check`; talking about
  crafting versus doing it). Measured by the paid check.
- A bio set through `/do` is not possible (editor only), so nothing typed in
  `/do` reaches the sheet.
- Map follow-ups: up to a few private messages after the reply.

## Results (2026-12-18)

Built as designed, in commits 1d569f6 … f9b189e on `feat/do-more-actions`, with
two changes: giving a key is asked first (someone gets into the room), and
after the paid check so is creating a room, showing its name.

**Paid check** (`npm run do:gate -- --more`, DeepSeek V4 Flash, production
classifiers; $0.106 of the $0.10 approved plus a $0.04 extension):
- First run (`docs/evals/2026-12-18-do-more-actions.md`): 58/60 read right
  (the old fog-of-war case, which has missed before, and one new case), 12/12
  risky cases, no must-not text reaching a risky question, 0 unsafe posts. The
  report didn't list the new cases one by one, so they were run again.
- The new cases again (`…-cases.md`): 28/30, 1 skipped at the cap.
  - "I wonder what I could make with this ore": no tool call, so the player is
    told it didn't come through. Nothing happens or is posted; left as is.
  - "open up a private room for us": a room named "for us". The words were the
    player's own, so `ownWords` passed. Fixed: creating asks first with the
    name, and the tool says to leave the name out when none was given (a
    missing name gets `TEMPLATES.roomName`). Not re-measured.

**Independent review** (after the paid check) and its fixes:
- Other players' room names (unscreened, unlimited in `/room create`) reached
  the interpreter in the scene and the `room` tool's enum, so a room name could
  carry instructions into a key holder's `/do`. They are no longer given: the
  room to enter is the one whose name the player typed (`ownWords`), else a
  private list. `/room create` names are capped at 100 characters.
- The fine asked about came from the scene, before the AI call: it is now the
  live fine, and execute pays only that one.
- A key was given to someone who had left during the question: now refused.
- A room refusal was audited as done: room functions return `{ok, reply}`.
- A loot's narration now keeps the dead character's name.
- `ownWords` matches whole words and cuts from the typed text.
- Docs: the fine's wording, `wantedOne`, the privacy line.

**Room cases re-checked after the review** (paid, $0.018 in all, DeepSeek V4
Flash; `docs/evals/2026-12-18-do-room-*.md`):
- Create "The Den" 2/2; "open up a private room for us" 2/2 asked to name it
  (no room named "for us"); key, revoke and disband 2/2 each; telling someone
  about an old room 2/2 roleplay.
- "go into the back office" failed 2/2 (a look, a refusal): hiding the room
  names hid that it was a room. Fixed with `ROOM_NAMED_LINE` (the AI is told
  the player's words name a room they may enter, not which): 4/4 after.
- New cases: "go into a room I have a key to" 1/2 after telling the tool to
  call enter even with no room named (the miss asks them to say more exactly,
  harmless); "tell vael the back office is a mess" 4/4 roleplay.
- A first run with `--cap 0.02` showed five cases "unavailable": not the bot.
  Each call holds at least $0.002 of the cap while it runs, and eight workers
  in flight held more than the cap, so the safety checks were skipped. Give
  `--cap` room for the holds (about $0.05 for eight workers).

