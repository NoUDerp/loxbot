# Character posts on by default (opt-out) — 2026-12-17

The user: "switch them on by default, it's opt-out setting". All three switches
start on; each can still be turned off.

## Switches

1. **Host (`CHARACTER_POSTS`).** Blank or unset means on, and only `false`, `0`,
   `no` or `off` mean off. A new `parseFlagDefaultOn` does this; `parseFlag`
   stays as it is. Compose passes an empty string when the variable is unset,
   which now means on.
   - **Discord refuses the login** when the bot asks for the Message Content
     intent and the intent isn't switched on in the Developer Portal. Default-on
     must never stop the bot from starting. `loginWithFallback`: if the message
     intents were asked for and the login fails for any reason, destroy that
     client, build a fresh one without them, log one clear line and log in once
     more. A second failure exits as before.
   - From the library source, a refusal (close code 4014) makes `connect()`
     reject with "Used disallowed intents" rather than hang. This hasn't been
     tried against Discord itself.
   - The process-wide error handlers are installed only once, however many
     clients are built.
2. **Server (`/gm config character-posts`).** On unless a GM has set it off:
   `config.character_posts !== '0'`. A GM's earlier "off" stays off.
3. **Player (Post as <name> on `/character`).**
   - A new character starts with it on (set in `createPlayer`'s insert, since
     an older database's column default is 0).
   - Rejoining keeps the player's setting, and so does starting over (carried
     like the narration language). A player who turned it off is never switched
     back on.
   - **One-time change to existing rows** (marker `post_as_character_opt_out`):
     where the server switch was never set, no player could ever have seen the
     button, so every player is switched on. Where it was set, players could
     have chosen, and their rows are left alone.

## Telling players

The welcome after `/register` and orientation already links the start channel.
While character posts reach that player (server on, bot reading messages,
player on), it adds a sentence: messages in game channels are reposted as the
character; start one with `\` to speak as yourself, or press the button on
`/character` to stop.

## Unchanged

- Without both Manage Webhooks and Manage Messages the bot leaves messages as
  typed and tells the moderators once per restart (`missingPermission`).
- Out-of-character prefixes, limits and the 180-day record stay as they are.

## Wording to fix

- PRIVACY_POLICY (section 1 "off by default…", plus the Last updated date)
- README (feature bullet and setup)
- USER_GUIDE (step 7, Character posts, For GMs)
- `env.ts` comment; `/gm config character-posts` description and status text
- both unified docs, `tests.md`, PROJECT_STATUS

## What the user still has to do

The bot can't switch on the Message Content intent in the Developer Portal.
Until the user does that and restarts the bot, character posts stay off and
the log says why.
