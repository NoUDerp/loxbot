# Book a seat any time — 2026-12-17

The user: "Booking a seat should always be available, not just boarding times.
It will be easier to grab a transport this way."

## Rules

- **Book a seat** is live whenever the starport has somewhere to fly.
  - While a shuttle boards, pressing it gives you a seat on that shuttle, as
    before.
  - Otherwise it books a seat on the next shuttle ("Seat booked on the next
    shuttle to **X**: boarding opens …, departs at …. Be here when it leaves.").
  - Pressing again cancels.
- When the next shuttle starts boarding, its bookings become seats if the
  player is still active, free, not wanted and not aboard something else.
  Mining stops for those standing at the starport. The bookings are cleared.
  At departure, only those present fly, as for any seat.
- **One seat at a time.** Booking at another starport drops your booking there,
  or your seat on a shuttle boarding there. You can't press a board you've left
  behind, so that seat would otherwise be stuck.
- While a shuttle is in flight, the board names the next destination: the next
  one in the rotation, which moves on when the shuttle lands.

## Data

`shuttle_bookings(user_id PK, route_id, booked_at)` stores bookings in their
own table. They can't go in `flight_passengers`: during a flight that list is
the people aboard, and they all land wherever it goes.

- Start over deletes your booking (it's in `WIPED_TABLES`).
- `/gm starport remove` clears that starport's bookings.
