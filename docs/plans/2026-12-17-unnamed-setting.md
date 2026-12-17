# The narrator doesn't name the setting — 2026-12-17

The user: "Can you reduce the way the narrator always seems to include the
name of the setting, i.e. "landing-port-37" etc. Descriptions of the setting
are fine but it feels monotonous the way it keeps referencing the name of the
location."

## Cause

In the AI log, most `/do` narrations at Landing Port 36 named it, often as its
channel name ("the hum of landing-port-36", "At landing-port-36 on Retaw").
Two things pushed it there:

- Both prompts give a "Setting:" line, and nothing said not to repeat it.
- Most `/do` facts ended "at <place>" ("drops … on the ground at Main
  Complex"), and the `/do` narrator must name every place in the facts.

## Change

- `SETTING_RULE`, in both prompts: don't name the setting or its planet, as
  readers already know where they are; describe the place instead, if it
  helps. The "Setting:" line stays, so the narrator can still describe it.
  Line narration's "never name a place that is not in the event line or
  setting" loses "or setting" (review).
- The `/do` facts no longer say where: drop, pick up, harvest, hunt, buy,
  sell, gamble, give and trade; a refused move "stays put".
- Kept: a place someone sets off for (a departure's destination, a refused
  move's target) is still named, as it's news.

Left as is (review): a place the player names in a roleplay `/do`, or a
destination that shares the setting's name, is still named; the facts or the
required strings win there.

This is a prompt rule, not a code check. How much it reduces the naming is
unmeasured without a paid run.
