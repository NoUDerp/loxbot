# Familiarity from talking and exchanges: design

2026-12-21. Approved by the user in conversation ("looks right, write the
design and build it").

## Intent

Familiarity is how well one character knows another, per pair and one way, from
0 to 100. It decides what `/look` reveals and whether a look is noticed. The
game designer's notes:

> I think it should be based on the amount you exchange items for sure higher
> value. Looking helps like a few points. Being in the same room should also
> work. Like 1 point per message posted. If someone doesn't talk, and only
> observes, it wouldn't be that high for themselves

Asked which way a message's point goes, the user chose **talking earns it**:
the person who posts comes to know the others in the room. They also chose to
keep a daily cap. The numbers below were proposed in conversation and approved
as a whole.

## Goals

- **Talking.** Each in-character message you post adds +1 to how well *you*
  know each other character in the same area. That means the same place's main
  area, or the same private room, wherever their character is now. They don't
  need to have written. A `/do` whose line is posted counts as a message.
  Lines starting `\`, `((` or `//` don't count, as now.
  - **Cap:** 10 a day per pair (UTC day).
  - Someone who only watches gains nothing from talk.
- **Exchanges.** A gift of credits, a gift of an item or a completed trade
  counts for both people, both ways.
  - **Gain:** 1 per 50 credits' worth, rounded down, at least 1 and at most 12
    per exchange.
  - **Worth:** credits at face value. Items at their item value (set by a GM,
    0 by default) times the quantity. A trade counts what went both ways.
  - **Cap:** 20 a day per pair.
  - No "once an hour" limit. No "they wrote here in the last 15 minutes" rule:
    a gift to someone silent in the room counts.
- **Looking:** unchanged. Your first look at them each UTC day adds
  `ceil((100 − points) / 25)`, so +4 from 0 and +1 from 75. It teaches the
  looker only.

## Non-goals

- No change to the tiers, to what `/look` reveals, to noticing or to forgetting.
- No GM setting for these numbers. They stay fixed in code, as today. This is
  the builder's call: the user handed over the how, and a setting can come
  later if the designer wants to tune them.
- Points already earned are kept as they are.

## What goes away

- **Time together:** +3 an hour both ways, 9 a day, for two characters who both
  wrote in a channel within 15 minutes. Talking replaces it.
- **Doing something together:** +2 an hour both ways, 6 a day, for a give, a
  trade or a posted `/do` naming someone. Gives and trades become exchanges.
  A `/do` that names someone is now a message like any other. The `/do`
  result's list of others it involved, used only for this, goes with it.
- **The record of who last wrote in each channel** (`scene_activity`): it is no
  longer written. The table stays, and the hourly prune clears what's left.

## Pace

Talking plus a daily look gives about 14 a day: Acquaintance on day 2, Familiar
on day 3, Well known on day 5 and Known inside out on day 6. With the full 20 a
day from exchanges it's about three days to the top. Today the most a pair can
gain is 19 a day. Now it's 34: 10 from talking, 20 from exchanges and 4 from a
look.

## Approaches

1. **Rework the gains in `familiarity.ts`** (chosen). One function counts a
   message, another counts an exchange's worth, and each is called from where
   messages, `/do` posts, gives and trades happen today. It uses the same
   tables and the same per-source daily cap.
2. **The same, with GM-tunable numbers** (config keys and a `/gm` setting).
   This means more surface and tests. It was deferred, since the designer's
   numbers are rough and fixed values are easy to change.

## Constraints

- Counting familiarity never stops the message, `/do`, give or trade it counts.
  A database error is logged and swallowed, as now.
- Only characters who are active and at the place count. Someone who left or
  started over is forgotten for good.
- The poster must be in the area they write in: a room's thread counts only if
  they're in that room.
- No message text and no message IDs are kept. A gain's key is made up from
  the time.
- Messages arrive only with character posts on (the Message Content intent).
  Without it, talking comes from posted `/do` lines alone.

## Left to the builder

- Function names and the key scheme for the uncapped-per-hour sources.
- How the worth of a stack or a unique item is looked up.
