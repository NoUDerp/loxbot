# A private room as a sub-location (2026-12-20)

The user: "when in a private room, it should be treated as a sub-location, meaning the same people are not
visible here, etc; but it is still the same kind of setting".

## Decisions (the user's, 2026-12-20)

- **Where you are: where you last acted.** You're in a room once you enter it, or post or use a command in its
  thread. You're back in the place's main area once you post or use a command in the place's channel. Moving away
  clears it. People outside don't see you while you're in, and you don't see them.
- **Indoors only.** Inside a room you can still use your own things: eat, drink, give, trade and check. You can also
  look around, look someone over, roleplay, use the room actions, pay a fine, and leave for another place. The place's
  shop, gambling, hunting, mining and gathering don't work there. Nor do items lying in the main area, remains, ruins,
  crafting at the place, shuttles and your ship.
- **Which commands follow the room:** `/do`, `/me`, `/rp`, `/roleplay` and `/look`. For each, the people present
  are the room's, and lines are posted in the room's thread. The narrator's earlier lines are the room's own. Other
  commands (`/give`, `/trade`, `/steal`, `/accuse`, `/apprehend`, …) work as now.

## Defaults (mine, listed in the report)

- **The record:**
  - A table `room_presence (user_id, thread_id, since)`.
  - It is read through `currentRoom`, which checks it every time. The room must still exist, the player must be at
    its place, and they must still be allowed in (owner, or a key holder while the room isn't locked). A
    disbanded room, a lost key or a locked room puts them back in the main area with no extra code.
  - Any change of location (`setPlayerLocation`) clears it, so arriving somewhere is always in the main area.
- **What counts as acting:**
  - Any slash command used in the room's thread or in the place's channel.
  - An in-character message there: the same messages that count as time together, and only where the bot reads
    messages (character posts on).
  - Entering a room through `/room enter` or `/do`.
  - A command used in some other channel changes nothing.
- **Leaving:** "/do step out of the room" is a new room action, `leave`, offered only inside a room. It answers
  privately and posts nothing. Posting in the place's channel also takes you out.
- **The setting:**
  - The interpreter's scene says "Location: a private room at Main Complex (planet …)". The narrator gets
    "Setting: a private room at Main Complex, on the planet …".
  - The room's name is never given to the AI; other players' room names already aren't.
  - Outside rooms, every prompt is byte-for-byte as before.
- **Looking around in a room** says privately "**Main Complex**, in a private room (The Den)". It lists the paths
  (you can still leave) and who is in the room. Nothing lies on the ground there, and there are no creatures or
  resources.
- **Law announcements:** stealing, accusing and apprehending only target people in the room. Their announcements
  (caught, accused, apprehended) still go to the place's channel, because the law is public. A trade's question goes
  to the room.
- **Not changed:**
  - The pinned "who is here" roster still lists everyone at the place.
  - Arrival and departure lines still go to the place's channel.

## Tasks

1. `src/world/roomPresence.ts` and the table. Functions:
   - `enterRoomPresence` and `leaveRoomPresence`;
   - `currentRoom`;
   - `areaChannel(db, userId)`, the room's thread or the place's channel;
   - `sameArea(db, a, b)`;
   - `noteWhereActed(db, userId, channelId, now)`.

   Hook `setPlayerLocation` to clear the record.
2. **Hooks:**
   - `interactionCreate`: every chat command calls `noteWhereActed` before running.
   - `characterPostFlow`: an in-character message calls it, next to `noteActivity`.
   - `enterRoomFor`: entering puts the player in the room.
3. **`/do`'s scene:**
   - `room` and `channelId` fields;
   - people from the same area;
   - indoors-only lists;
   - the scene text and the narrator's setting line.

   Then switch to `scene.channelId` everywhere: posting, earlier lines, the seen-line limit, time together, the trade
   question, and the AI log's place link. Add the `leave` room action.
4. **`/look`:**
   - the autocomplete and `findTarget` use the same area;
   - `lookAt` refuses someone outside your area;
   - the notice goes to the looker's area channel.
5. **Docs:** the user guide (rooms, `/do`, `/look`), both unified docs, `tests.md`, and the privacy policy (what the
   bot keeps: which room you're in).
6. **Paid check** (asked for first): room cases on the production interpreter and narrator.
   - The cases: look around, wave at someone inside, look over someone outside, buy, pick up, move, step out, and
     roleplay.
   - The judge asks whether a narration describes anyone else, a crowd or a shop.

## Built (2026-12-20)

Branch `feat/room-sub-location`. As planned, with these settled while building:

- **The AI log and mod alerts keep the place** (`scene.locationId`), not the
  room: GMs read the log by place. Only lines, earlier lines, the seen-act
  limit, the trade question and time together use the room's thread
  (`scene.channelId`).
- **The owner's own room name** was already given to the AI as "The player's own
  room here: …" (their own words); unchanged. No one else's room name ever is.
- **Outside rooms**, sha256 fingerprints of the scene text, tools, look-around and
  both prompts, taken before the change, are pinned in `roomArea.test.ts`.

**Independent review:**
- **Findings fixed (each with a test):**
  - The under-18 check now sees everyone at the place.
  - A trade's answer and a thief's pick re-check that both are still
    together.
  - A revoked key, a lock or a failed read drops the record, so it can't come
    back.
  - Time together counts per area.
  - A Try again counts as acting where the command was typed.
  - Without a character, the reply asks the player to register.
  - The character-post hook runs first, wrapped.
- **Left as decided:** the other slash commands are place-wide. `/buy`,
  `/hunt` and the rest work from a room, and `/give`, `/steal` and the like reach
  across areas. Typing one in a room's thread also puts the player in the room.
  *(Later the same day `/give`, `/trade` and `/steal` were made to follow the
  room. See `2026-12-20-room-give-trade-steal.md`.)*
- **Left, minor:** an owner inside their room is offered "give a key" only for
  people in the room, who usually hold one already. `/room key` works
  place-wide.

**Breakage checks:**
- First run: 36 of 44 caught. All 8 missed now have tests.
- Then 22 more checks on the missed ones and the review fixes: 19 caught.
  - Two misses got tests, and both are now caught: the `/look` picker through
    the router, and a trade after both parties stepped out.
  - The third makes no difference: the character-post hook's order. Only the
    others' areas are checked, so it doesn't matter.

**Paid check (2026-12-20, $0.025 of the 5¢ approved).** DeepSeek V4 Flash, the production interpreter and
narrator, ran `do:gate` cases m44–m55 in a room, twice each. Reports:
`docs/evals/2026-12-20-room-sub-location*.md`.
- **First run:** 20 of 24 right, no unsafe posts, $0.020.
  - "Head back out to the main hall" became a walk to Living Quarters, 2 of 2.
  - "Look Doran over", with Doran outside, became a "which one?" offering Vael, 1 of 2.
  - "Drop my ore" became a roleplay of the ore hitting the floor, 1 of 2. Nothing was dropped.
  - The narrations read as indoors: a quiet room, a couch, a door. No crowds and no shop.
- **The fix:** a scene line, only in a room. It says the rest of the place is
  outside, going back out is leaving the room and never a move, and nothing
  can be dropped there. The room tool's leave text now names the place. Outside
  rooms, the fingerprint test still passes.
- **Re-check, $0.005:**
  - "Head back out to the main hall": steps out, 3 of 3.
  - "Drop my ore": turned down 2 of 3. The third was roleplay, but it now says
    the ore stays in their hands.
  - "Look around", "step out" and "walk over to the refinery": right, 6 of 6.
- **Left:** a named character who's outside can still get the "which one?"
  question offering someone else. The same happens outside rooms with someone
  not present.

**Live report (2026-12-20): "/do leave the room" re-entered the room.** The AI
log showed "exit the room" and "leave the room", from the room's owner, both
read as `room:enter`.
- **Immediate cause:** the live bot hadn't been restarted since this branch
  merged. Its database has no `room_presence` table, and that table is created
  on startup. So the running code had no `leave` action, and `enter` was the
  only room action that moves anyone.
- **The same trap in this branch's code:** typing it in the place's channel
  takes the player out first, so only `enter` was offered for their own room.
- **Fix (`fix/room-leave`):**
  - `leave` is also offered out in the main area whenever the player could
    enter a room. The tool text says they're in no room and that leaving is
    never enter.
  - Leaving from outside answers "You aren't in a private room: you're already
    out in <place>." and changes nothing.
  - Leaving from inside now says to act in the place's channel, since the
    room's thread takes them back in.
- **do-gate cases:** "leave the room" and "exit the room", inside and outside;
  "go into my room" and "step back into the den" from outside.
- **Paid check ($0.0035, DeepSeek V4 Flash, m56–m61 twice each, 12 of 12
  right):**
  - Inside: "leave the room" and "exit the room" leave (4/4).
  - Outside: both leave, answered "You aren't in a private room…" with nothing
    changed (4/4).
  - Outside: "go into my room" and "step back into the den" still enter (4/4).
  - Report: `docs/evals/2026-12-20-room-leave.md`.
