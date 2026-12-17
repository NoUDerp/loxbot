# Booking a shuttle with `/do` — 2026-12-17

The user: "booking travel doesn't work with /do actions like it should".

## Cause

In the AI log (entries 23 and 24), a player at the starport
`port-space_elevator` typed `/do book a seat on the shuttle to
landing-port-36` twice. That starport's only destination was landing-port-36.

- `/do` had no booking action, so the interpreter called
  `move {destination: landing-port-36, method: vehicle}`.
- Another planet has no path, so the move failed.
- The narrator described sealed boarding doors.

## Change

- **Shared booking.** The button's toggle is split into `bookSeat` (never gives
  a seat up), `cancelSeat` and `seatMessage`. The button composes them as
  before. `/do` uses them directly, so asking twice can't cancel a seat.
- **Scene.** At a starport, the scene names where the next shuttle flies, the
  other starports, and the player's seat. Starport names are public there, on
  the board.
- **Tool.** `book_shuttle {destination?, cancel?}` is offered at a starport
  only. The interpreter prompt says to use it for flying, with `move` for
  paths on the ground.
- **Code fallback.** The model may still call `move`, as it did twice live.
  From a starport, a `move` that can't be walked to another starport books
  instead. This is unit-tested; the model's tool choice is not (that would be
  a paid run).
- **Private.** Booking through `/do` posts nothing, like the button.
- **Wrong destination.** If the player names a starport the next shuttle isn't
  flying to, nothing is booked, and the reply says where it does fly.
- **Away from a starport.** A failed move to another planet names the starport
  on this one.

This builds on the booking review fixes (`fix/booking-review`): a booking now
remembers its destination.
