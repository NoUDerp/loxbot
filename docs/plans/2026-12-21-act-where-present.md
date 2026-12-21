# Acting where your character is (2026-12-21)

**Ask:** "operators that are always in every single room sometimes accidentally
do actions where their character is not present - this should not be allowed
with a simple error message that's privately only seen by the operator making
the mistake."

## Before

A command typed in another place's channel ran where the character is: a
`/do` there posted its line in the character's place, a `/give` gave to
someone there. Character posts already left a message as typed when the
character is elsewhere.

## Design

- `Command.actsInWorld` marks actions. The router refuses a flagged command
  typed in a place's channel, or any thread under it, unless the character is
  at that place: a private reply, and nothing runs, not even the
  room-presence note.
- Not flagged: commands that only show you something, character setup, and
  the GM and AI tools. Channels that are no place are unchanged.
- A test lists every command on one side, so a new one must be placed.

## Not covered

- Buttons and reaction prompts from an earlier command (a `/do` Try again)
  aren't slash commands; they keep the channel of the command that made them.
- Players see only their own place, so for them this changes nothing in
  practice.
