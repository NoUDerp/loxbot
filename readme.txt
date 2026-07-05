==============================================================================
 loxbot — setup, configuration, and running with podman / docker compose
==============================================================================

loxbot is a Discord roleplaying-world bot (discord.js v14 + TypeScript, with a
single-file SQLite database). This file covers how to configure it and run it in
a container. For the game rules see:
    docs/specs/GAME MECHANICS - UNIFIED.md
For the code/architecture/schema reference see:
    docs/specs/CODE MECHANICS - UNIFIED.md
README.md remains the developer (non-container) guide.

These instructions use podman / podman-compose; the exact same commands work
with `docker` / `docker compose` (swap the command name).


------------------------------------------------------------------------------
 1. Create the Discord application
------------------------------------------------------------------------------
1. Go to https://discord.com/developers/applications and create an application.
2. Add a Bot to it. Copy the BOT TOKEN  -> goes in DISCORD_TOKEN.
3. On "General Information", copy the APPLICATION ID -> goes in CLIENT_ID.
4. Under Bot > Privileged Gateway Intents, enable:
      - SERVER MEMBERS INTENT   (required: member tracking, wanted role)
   (The bot also uses the Guilds and Message Reactions intents — those are
   non-privileged and need no toggle.)
5. Invite the bot with an OAuth2 URL (Developer Portal > OAuth2 > URL Generator)
   that includes BOTH scopes:
      scopes:  bot  applications.commands
   (applications.commands is what makes the slash commands appear — it's a scope,
   not a permission.)

   Bot PERMISSIONS — grant exactly these eleven (do NOT grant Administrator):
      - View Channels        see/fetch the channels it manages and posts in
      - Manage Roles         per-user channel visibility overwrites + wanted role
      - Send Messages        departure/arrival/weather/boarding/error notices, roster
      - Embed Links          weather + error + character-sheet embeds
      - Read Message History fetch/edit its pinned messages + the boarding message
      - Add Reactions        seed the boarding reaction
      - Manage Messages      pin weather/roster messages; remove invalid boarding reacts
      - Manage Nicknames     set a player's server nickname to their character name
      - Create Private Threads  make private "room" threads in a location
      - Send Messages in Threads  post inside room threads
      - Manage Threads          add/remove room members, delete rooms
   Shortcut: permissions integer = 361177846336 (these eleven).
   (Rooms are private threads; without the three thread permissions the /room
   commands fail gracefully but rooms won't work.)
   Not needed/avoided:
   Administrator, Manage Server, Kick/Ban, Manage Webhooks, Manage Channels.
   (Nickname sync is best-effort: without Manage Nicknames it silently no-ops and
   registration still succeeds — so the game works, players just keep their names.)

   IMPORTANT after dropping Administrator:
      - The bot's own highest role must sit ABOVE the configured "wanted" role,
        and ABOVE any member whose nickname it sets (it cannot rename the server
        owner — a Discord limitation — so the owner keeps their own nickname).
      - Its role must be able to View Channels in your world categories.
   This is per server — each server you add the bot to grants its own permissions.


------------------------------------------------------------------------------
 2. Configure settings (.env)
------------------------------------------------------------------------------
Copy the sample and fill it in:

      cp .env.sample .env

Edit .env:
   DISCORD_TOKEN  = (required) the bot token from step 1
   CLIENT_ID      = (required) the application id from step 1
   GUILD_ID       = (optional) a server id. If set, slash commands register to
                    that one server INSTANTLY (good for setting up on ONE
                    server). For MULTIPLE servers leave it EMPTY so commands
                    register globally in every server (up to ~1 hour to appear).
   DATABASE_DIR   = leave as-is. The bot keeps ONE database file per server
                    (data/guild-<id>.db) so each Discord server is a separate,
                    isolated world. Under compose this is /app/data (volume).

Never commit your real .env (it is git-ignored).


------------------------------------------------------------------------------
 3. Build and run with podman-compose
------------------------------------------------------------------------------
Build the image and start the bot in the background:

      podman-compose up -d --build

Follow the logs (you should see "Logged in as ..."):

      podman-compose logs -f

Stop it (the database survives in the ./data folder on the host):

      podman-compose down

Rebuild after pulling new code:

      podman-compose up -d --build

Plain podman, without compose, also works:

      podman build -t loxbot .
      podman run -d --name loxbot --env-file .env \
          -v ./data:/app/data loxbot


------------------------------------------------------------------------------
 4. Slash commands (registered automatically)
------------------------------------------------------------------------------
The bot registers its slash commands with Discord AUTOMATICALLY on startup —
on the first successful connection, and again only when the command set or the
target scope changes (it stores a hash so restarts make no redundant calls).
You don't need to run anything by hand.

  - GUILD_ID set in .env  -> commands appear in that server instantly.
  - GUILD_ID empty         -> commands register globally (up to ~1h to appear).

Optional manual re-register (rarely needed, e.g. to force it):

      podman-compose run --rm loxbot node dist/deploy-commands.js


------------------------------------------------------------------------------
 5. First-time in-Discord setup (as a server admin)
------------------------------------------------------------------------------
Once the bot is online and commands are registered, bootstrap the world with the
/gm commands (you need the GM role you configure, or server admin to set it):

   - /gm config gm-role          set which role may use /gm
   - /gm world add-planet        register a Discord category as a planet
                                 (every text channel in it becomes a location;
                                  existing channels are picked up immediately)
   - /gm world list              show planets and their registered locations
   - /gm config spawn            set the starting location
   - /gm config respawn          (optional) where the dead reappear
   - /gm config wanted-role      (optional) the subtle "wanted" role to mirror
   - /gm prison planet / cell-add (optional) start new players imprisoned

Weather (optional): a location only has weather if it has a BIOME, and a biome
only produces weather if it has conditions to draw from.
   1. /gm weather seed-defaults
        Creates starter conditions (clear/rain/storm/blizzard) and two ready
        biomes: "temperate" and "arctic".
   2. Give locations a biome (weather then appears immediately — a pinned embed
      plus an announcement — and changes on its own every ~15 min):
        /gm weather terraform-planet planet:<slug> biome:temperate   (whole planet)
        /gm weather terraform location:#<channel> biome:temperate     (one place)
      The <slug> is the planet name shown by /gm world list (e.g. "kepler").
   3. /gm planet climate planet:<slug> biome:temperate   (optional)
        Sets a default biome so locations you ADD later inherit it automatically.
   4. /weather                shows a location's current weather.
      /gm weather interval seconds:<n>   changes how often it updates.
   To build your own instead of the defaults: /gm condition add, then
   /gm biome add, then /gm biome condition (assign at least one condition to the
   biome — a biome with none generates no weather), then terraform.

See "GAME MECHANICS - UNIFIED.md" (chapter 18, Quick reference) for the full
command list and tunable defaults (travel times, weather interval, steal odds,
shop margins, wanted duration/fine, etc.).


------------------------------------------------------------------------------
 6. Data & backups
------------------------------------------------------------------------------
Each Discord server has its OWN database file: data/guild-<server-id>.db, in the
./data folder on the host (bind-mounted to /app/data), so worlds are isolated
and survive restarts/rebuilds. Back up by copying the ./data folder. A GM can
also snapshot their server's database in-Discord with /gm player backup.
(SELinux note: if the container can't write to ./data, change the mount in
docker-compose.yaml to "./data:/app/data:Z".)

Upgrading from a single-world build: if you have an old ./data/world.db, the bot
adopts it automatically as your server's database on first startup, but ONLY
when the bot is in exactly one server. If it's in several, rename world.db to
data/guild-<your-server-id>.db yourself before starting.


------------------------------------------------------------------------------
 7. Troubleshooting
------------------------------------------------------------------------------
"Missing required environment variable: DISCORD_TOKEN" even though .env exists:
  The container receives its config as real environment variables. Compose
  reads the project's .env file and passes the values in via the "environment:"
  block (${DISCORD_TOKEN}, etc.) — so the .env must be readable by compose at
  run time. Check:

    - The file is named ".env" (not ".env.sample") and sits in the SAME
      directory as docker-compose.yaml (the directory you run compose from).
    - Its lines are plain KEY=VALUE:
          DISCORD_TOKEN=...        (no quotes, no spaces around "=", no "export")
    - Confirm the value reaches the container:
          podman-compose run --rm loxbot printenv DISCORD_TOKEN
      (empty output = not being passed; a value = it is)
    - Windows-edited .env files can carry CRLF line endings; save as LF.
    - With plain podman (no compose) pass the file explicitly:
          podman run --env-file .env ... loxbot
==============================================================================
