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
