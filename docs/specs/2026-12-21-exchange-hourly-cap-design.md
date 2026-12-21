# An hourly limit on familiarity from exchanges: design

2026-12-21. A small change to the familiarity rework
(`2026-12-21-familiarity-talk-exchange-design.md`).

## Intent

The review of that rework found a farm. Every exchange adds at least 1, with no
hourly limit and no "they wrote lately" rule. So one player alone can give a
silent character 1 credit 20 times in a minute and gain +20 for both of them.

The user: "limit the points that can be generated giving gifts within an hour;
giving can still happen but it doesn't increase familiarity when limited". On
trades: "trades should not be capped, only the familiarity that increases with
it".

## The design

- The familiarity an exchange adds is limited to **12 per pair in any 60
  minutes**. Exchanges are gifts of credits or items, and completed trades.
  - It's a rolling hour: points earned more than 60 minutes ago no longer count
    toward it.
  - The 20-a-day cap per pair stays.
  - An exchange past either cap is cut to what's left, or adds nothing.
- **The action itself is never limited.** The gift or trade always goes through
  and the items or credits move. Only the familiarity gain is capped.
- Nothing tells the player. Gains are already invisible except on a look card.

## Approaches

- **Chosen: one hourly cap on the existing `exchange` source.** It covers gifts
  and trades alike and is enforced in the same place as the daily cap.
- **Not chosen:** the user's first message said gifts; their follow-up said
  trades' familiarity is limited too. There is no case for splitting the two.

## Calls made without asking

- **The number: 12.** That's one exchange at the 12-point maximum, so a
  generous gift still counts in full. Farming tiny gifts now takes about an hour
  to reach the daily 20 (12 at once, then 8 as those drop out of the window),
  instead of a minute (corrected after review: not "two separate hours"). Offered to the user as the
  recommendation (alternatives 6 and 4); the user didn't pick another.
- A rolling hour, not a clock hour, so the limit doesn't reset when the clock
  reaches the hour.

## Left to the builder

- How `grant` takes the extra window. The look and talk sources must stay
  unchanged.
