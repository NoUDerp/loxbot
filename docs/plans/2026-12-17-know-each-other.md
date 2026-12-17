# Knowing each other: Perception per pair — 2026-12-17

The user: "is it possible to make perception specific for each player to every
other player combination; the more interactions or time spent together results
in better perception of the other player, then look reveals more essentially
when you get to know somebody". Asked how, they chose **only per pair**: drop
the general Perception skill; what `/look` shows depends only on how well you
know that person.

## Before

One Perception skill per player (0–100, start 10), grown by looks (first look
at a character per UTC day, 5 characters a day, +4 falling to +1) and +1 per
new place stood in. `/look` tells more at 15 (condition), 35 (wealth), 55
(gear), 75 (full condition). The target notices a look if their Perception is
higher than the looker's. The sheet and the look card show it.

## After

**Familiarity**, per ordered pair: how well A knows B, 0–100, starting at 0
(a stranger). Kept in `familiarity (user_id, other_id, points)`.

What grows it (constants in `src/world/familiarity.ts`):

| Source | Gain | Limit |
|---|---|---|
| **Time together**: A is active in a channel (an in-character message in a place's channel or a room there, reposted or not; or a posted `/do`), and B was active in the same channel in the last 15 minutes and is still in the place | +3 each way | once per pair per UTC hour; 9 a day |
| **Interaction**: a give, a completed trade (`/give`, `/trade`, or through `/do`), or a posted `/do` that involves them (`involved`: named, or the action's other party) | +2 each way | once per pair per UTC hour; 6 a day |
| **A look**: A looks B over (`/look` or `/do`) | A→B only: +4 falling to +1 as it rises (as before) | the first look at B per UTC day |

A give or a `/do` counts only if B was active in the same place in the last 15
minutes, so an idle character can't be farmed; a trade counts regardless (B
accepted it). Out-of-character lines don't count. The channel, not the place,
decides time together: someone in a private room isn't with someone in the
public channel. Message events arrive only with `CHARACTER_POSTS` on (the
Message Content intent); without it, time together is posted `/do` lines alone.

Pace, at most 19 a day per pair (19, 38, 56, 73, 90 after days one to five):
one two-hour session gives about 14 (6 + 4 + 4); with interactions in three
separate hours a day, a day reaches 15 (Acquaintance), two 35 (Familiar), three
55 (Well known), five 75 (Known inside out). Chatting alone (9 a day plus a
look) takes about twice as long.

Review (2026-12-17): a `/do` look counts as `/look` only (its notice isn't time
together, its target isn't an interaction); a failed `/do` is no interaction; a
give or trade through `/do` counts once (its own hook); pins, forwards and
voice messages don't count; an actor who left meanwhile isn't re-known; the
hooks never throw at what they count (logged), and a trade counts after it
commits. The privacy policy says messages are noted for time together even with
character posts off.

(First draft: +1/+2 a time and 6 a day each, about 16 a day only with play in
six separate hours; raised after review so a real session moves the needle.)

**What `/look` shows** uses the looker's familiarity with that target, with
the same thresholds as before (15 / 35 / 55 / 75). Tiers: Stranger (<15),
Acquaintance, Familiar (35), Well known (55), Known inside out (75).

**Noticing:** the target notices a look when they know the looker better
than the looker knows them (the old rule, per pair). Two strangers: no
notice.

**Shown:** the look card's footer: "You know Vael: 23 (Acquaintance) +4".
The sheet's Perception field becomes **Knows best**: up to 3 characters with
their tiers. `/do look_at`'s description no longer says Perception.

**Gone:** the Perception skill, its +1 per new place, and the 5-a-day limit
on looks (it stopped farming one global number; per pair there's nothing to
farm across people). The `player_skills` and `skill_gains` tables stay in the
schema (no destructive migration), unused; existing Perception points are
dropped, as the user chose.

**Kept, and privacy:** the familiarity numbers per pair (new data: who has
spent time with whom, roughly how much), until either character starts over or
leaves;
`scene_activity` (who was last active in which place) for an hour, to measure
time together; `familiarity_gains` (what counted, so nothing counts twice)
for two days. The guide's privacy section says so.

**Start over, or leaving:** the new character is a stranger to everyone and
everyone to it: both directions go (a player who leaves and rejoins makes a new
character).

**On deploy:** every pair starts at 0, so for the first days a look tells
nothing beyond the profile, even for players who had earned Perception. The
card says "Nothing more yet: you'll read more as you get to know them."

**Noticing, in practice:** only looks are one way, so "knows the looker
better" mostly means "has looked at them more". A first look is never noticed,
and someone who looks often is seldom noticed. Kept in one function
(`noticesLook`) to change easily.
