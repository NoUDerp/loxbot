# Departures board — 2026-12-17

The user: "I need an alternative to broadcasting advertisements about
interstellar travel; it's quite annoying how frequently it happens." On their
server each of two starports opened boarding every 5 minutes. Each time someone
was there, it posted a new "A shuttle to … is boarding — react 🚀 to board"
message, which stayed in the channel. They picked option 1: a departures board,
one message per starport edited in place.

## Rules

- Each starport has **one board message**. The bot posts it once, pins it if
  it can, and after that only edits it. It never posts a new boarding message.
- The board shows one of:
  - **Waiting:** "Next shuttle: **Dock**. Boarding opens in 3 minutes, departs
    at 14:05." (The destination comes from the rotation.)
  - **Boarding:** "Now boarding: **Dock**, departs in 40 seconds."
  - **In flight:** "The shuttle to **Dock** is in flight. Next boarding opens
    in 4 minutes."
  - **No destination:** "No other starports to fly to yet."
- Times are Discord timestamps (`<t:…:R>`, `<t:…:t>`). They count down and
  show in each reader's own time zone without any edits. The board is edited
  only when its text changes: about three times per shuttle.
- A **🚀 Book a seat** button sits under the board and works only while
  boarding. Clicking it books you, and clicking again gives the seat up. The
  replies are private. The rules are the old reaction's: you must be at the
  starport, not imprisoned and not wanted. Outside boarding the button is
  greyed out.
- Reactions no longer board anyone, so the reaction handler goes.
- "The shuttle to … departs" and the arrival line stay, and they're still
  posted only when someone's aboard.
- Board message deleted (Discord says Unknown Message): the next tick posts a
  new one. Any other fetch error skips that tick, so there's no duplicate on a
  network blip. `/gm starport remove` deletes the board.

## Data

`starport_boards(route_id PK, message_id, content)`: the last text and button
state posted, so an unchanged board costs no API calls.

## Files

- `src/world/departures.ts`: `boardView(db, route, now)` → `{ content, open }`
  and `toggleSeat(db, user, route, now)`.
- `src/db/repositories/starportBoards.ts`.
- `src/discord/departuresBoard.ts`: `refreshBoard`, `removeBoard`, the button
  (`shuttle:seat:<routeId>`) and its handler. The button is routed in
  `interactionCreate`, so it works after a restart.
- `transit.ts`: the tick and reconcile refresh each board; `openBoarding` and
  the boarding post go.
- Docs: the guide, both unified docs, tests.md and the README.
