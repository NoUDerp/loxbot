# `/room key` follows the room (2026-12-20)

**Ask:** "make /room key follow the room too". This follows
`2026-12-20-room-accuse-apprehend.md`.

## Before

`/room key` gave a key to any server member, even someone with no character
or at another place. `/do`'s key action already required someone in the same
area (`execute.ts`, review 2026-12-18 and 2026-12-20).

## Design

- **The grant** (`roomKeyFor` in `src/discord/roomFlow.ts`, shared by `/room`
  and `/do`) requires `sharedLocation`: both active, at the same place, and in
  the same area.
  - Otherwise: `NOT_TOGETHER`, "They aren't here with you.", the same words for
    another area, another place or no character.
  - Yourself: "You can always enter your own room."
- **Revoke** has no area check. Taking a key back must work wherever the holder
  is, including inside the room while the owner is out.
- **`runRoomKey`** refuses a grant typed in a room's thread the owner can't be
  in (`notInRoomReason`), as the other room commands do. Revoke isn't guarded,
  so it always works.
- **Description:** "Give someone here with you a key to your room".
- Nothing the AI reads changes, so no paid check.

## Outcome

- **Tests** (`src/discord/roomFlow.test.ts`):
  - owner in the room and target outside;
  - both outside;
  - target in another room;
  - another place, and no character;
  - yourself;
  - revoke anywhere;
  - the thread guard, through `/room`;
  - the description.
- **Breakage checks:** 5 of 5 caught. The description check was added after
  the first run missed it.
- **Checks:** all tests pass.

**Independent review:** nothing serious. Fixed:
- **An owner inside their own room** can never usefully give a key, since
  everyone in it holds one. The refusal now adds "You're in your room: give
  keys from <#place>.", and the guide says to give keys from the place's
  channel.
- **Tests:** a grant with both in someone else's room; the thread guard letting
  the owner through in their own room's thread.
- **Comments and docs:**
  - the comment wrongly said "as the other room commands";
  - "with anyone at the place" for revoke became "wherever they are";
  - `NOT_TOGETHER`'s doc now covers keys and no character;
  - the code doc's `roomFlow.ts` entry;
  - the `/do` refusal wording.
