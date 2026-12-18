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
| `pay_fine` | the player is wanted for a crime a fine settles | none | yes: fine and balance | none (private) |
| `charter` | at a starport, owning a ship | `destination` (enum), `ship` (enum, when more than one) | yes: fuel and time | the movement system's own lines |
| `room` | always (create), or own/enterable rooms | `action`, `name` (create), `room` (enter), `person` (key, revoke) | disband only | none (private) |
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
