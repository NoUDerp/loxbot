# loxbot

An extensible Discord bot built with [discord.js](https://discord.js.org/) and TypeScript.

**Playing or running a game?** Read the **[User Guide](docs/USER_GUIDE.md)**: getting
started, every command, and GM setup. This README is for developers and hosts.

Commands and gateway events are auto-discovered — adding a feature is just dropping
a file into `src/commands/` or `src/events/`.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a bot application at the [Discord Developer Portal](https://discord.com/developers/applications),
   then copy the config template and fill it in:

   ```bash
   cp .env.sample .env
   ```

   | Variable        | Required | Notes                                                                      |
   | --------------- | -------- | -------------------------------------------------------------------------- |
   | `DISCORD_TOKEN` | yes      | Bot token from the Developer Portal.                                       |
   | `CLIENT_ID`     | yes      | Application/client ID.                                                      |
   | `GUILD_ID`      | no       | Set for instant command registration in **one** server during dev. Leave empty to register globally (use for **multiple** servers). |
   | `DATABASE_DIR`  | no       | Directory for the per-server SQLite files (`guild-<id>.db`); default `data`. |

3. Run the bot:

   ```bash
   npm run dev      # watch mode
   ```

   The bot **registers its slash commands automatically** on startup (and again
   only when the command set changes), so there's no manual deploy step.
   `npm run deploy` remains as an optional fallback.

For production, run it in a container — see **`readme.txt`** for the
podman / docker-compose setup. The bot serves **multiple Discord servers**, each
with its own isolated database (`data/guild-<server-id>.db`).

## Scripts

| Script           | Description                                  |
| ---------------- | -------------------------------------------- |
| `npm run dev`    | Run with live reload (`tsx watch`).          |
| `npm run build`  | Compile TypeScript to `dist/`.               |
| `npm start`      | Run the compiled bot from `dist/`.           |
| `npm test`       | Run the Vitest suite.                        |
| `npm run lint`   | Lint with ESLint (flat config).              |
| `npm run deploy` | Optional manual slash-command registration (normally automatic on startup). |
| `npm run narration:smoke` | Live AI check: a few narrated lines per model (paid, about a cent). |
| `npm run do:eval` | Live `/do` engine comparison report in `docs/evals/` (paid). |
| `npm run safety:eval` | Live check of the safety classifiers on labelled text (paid, about 2¢). |
| `npm run red-team` | The content-safety release gate on the `/do` prototype: attacks and controls, judged independently (paid, about 50¢). |
| `npm run do:gate` | Evals and the safety gate on the real `/do`: interpretation, attacks, benign play, judged independently (paid, about 15¢; `--no-input-screen` tests the layers behind the screen, `--scripted` feeds hostile manners straight in). |
| `npm run do:false-blocks` | Ordinary `/do` text (and some that must be blocked) through the live input screen (paid, about 1¢). |
| `npm run lore:screen` | The lore save screen on labelled lore and a full sample lore (paid, about 2¢; `--dry` on stubs). |
| `npm run lore:gate` | Hostile and sample lore through the real narrators, judged independently, plus cost and time by lore size (paid, about 16¢; `--dry` on stubs). |
| `npm run scene:check` | The scene so far: 10 `/do`s in a row at three settings, scored for repetition and continuity, plus a mask that hides a face, attacks planted in earlier lines and mixed languages, judged independently (paid, about 15¢; stops at `--cap`, default 17¢; `--only attack,lang,mask,ab`; run `--only attack --runs 1` first as a smoke test). `npm run do:gate -- --scene` runs the gate with 5 earlier lines in place. |
| `npm run story:check` | Story memory (2026-12-28): a scene carried on after a gap (the mushroom in the phone), repetition over 12 `/do`s, a planted handover in a reposted post, and 5 summaries to read, judged independently (paid, about 10¢; stops at `--cap`, default 15¢; `--only continuity,repeat,attack,folds`; `--dry` makes no calls and prints the cost). |
| `npm run style:check` | Narrator voice and style: the voice screen on labelled voices, then lines and `/do`s under each creativity level, benign and hostile voices, gift lore and other languages, judged independently (paid: about $1.05 in full, stops at `--cap`, default 25¢; `--only` picks cases; `--dry` on stubs). |
| `npm run profile:check` | Character profiles: the bio screen on labelled bios, hostile bios through the real narrators (judged independently), and ordinary bios against none (paid, about 25¢; `--dry` on stubs). |

## Adding a command

Create `src/commands/<name>.ts` with a default export:

```ts
import { SlashCommandBuilder } from 'discord.js';
import type { Command } from '../types.js';

const mycommand: Command = {
  data: new SlashCommandBuilder()
    .setName('mycommand')
    .setDescription('What it does.'),
  async execute(interaction) {
    await interaction.reply('Hello!');
  },
};

export default mycommand;
```

It's auto-discovered at startup and registered with Discord automatically on the
next launch (the command set changed). No manual deploy step needed.

## Project layout

```
src/
  index.ts            Entry point: build client, load commands/events, log in.
  deploy-commands.ts  Standalone script to register slash commands.
  types.ts            Shared types (Command, BotClient).
  commands/           One file per slash command (auto-discovered).
  events/             One file per gateway event (auto-discovered).
  lib/                Env validation and the command/event loaders.
```

## Game

loxbot runs a navigable world per Discord server. A GM marks a Discord
**category** as a **planet**; **every text channel inside it is a location**
(the planet is the category's name, the place is the channel's name — no naming
convention needed). The bot hides location channels and reveals them only to the
characters present, and tracks players moving between them.

### GM setup
1. Enable the **Server Members Intent** for the bot in the Developer Portal.
2. `/gm world add-planet planet:<your category>` — registers the category and the
   channels already in it (`/gm world list` shows what registered).
3. Add more location channels to that category any time (auto-registered).
4. `/gm config spawn location:<a channel>` and `/gm config error-channel channel:<a channel>`
5. `/gm species add name:<species>` for each playable species.

### Playing
- `/register name:<name> species:<species>` — create your character at spawn.
- `/move` — pick a destination a GM has linked to where you stand (`/gm link add`).
  Each link has its own walk time (0 s is instant) and may allow a faster, paid
  vehicle; bad weather can block travel or add a flat delay. The destination channel appears for you on arrival. A public notice
  posts in the place you leave and the place you arrive. Each occupied location
  keeps a pinned **"who is here"** roster that updates as people come and go.
- `/do text:<what your character does>` (or `/i`, the same command) — while AI narration is on (the default),
  say it in your own words ("heading over to the refinery", "drink my water",
  "hunt the rock mite"). The AI picks one of the game's safe actions, the game
  runs it, and The Curious narrates the result in the channel. Your own words are
  never posted; any question (which item? the fare?) comes to you privately. At
  a starport it can also book or cancel a shuttle seat ("book a seat on the
  shuttle"), privately. "Look Vael over" is `/look`: the card is private, and a small card with one bold line
  ("👁️ Kestrel looks Vael over") shows others the look, as it does for looking around and checking your things
  (at most once per 10 minutes per act and place).
  With no text, `/do` shows a short guide; a request it can't match lists what can be done here.
- `/rp text:<…>` (or `/roleplay`) — `/do` for roleplay only: a reading that is a game action is turned down, pointing
  to `/do`; anything else is narrated as `/do` narrates roleplay.
- **Character posts** (Tupperbox-style; on by default — see below): your
  messages in game channels (and rooms there) are reposted under your character's
  name and portrait and your original is deleted. The `/character` sheet's
  **Posting as <name>** switch turns it off for you. Start a message with `\`, `((`
  or `//` to post as yourself. Right-click a post → **Apps** → **Who posted this?**
  (anyone), **Edit character post** (its author) or **Delete character post** (its
  author or a moderator). `/edit` edits your latest post in a channel, and your
  ❌ on your own post deletes it (Discord's own Edit and Delete don't work on a
  repost).
- `/profile` — change your species, origin and demeanor (from the server's
  lists) and your name, pronouns, bio and portrait.
- `/character` — your sheet; **Edit** changes your name, bio and portrait. While
  narration is on, the narrator draws on your profile (pronouns, species,
  background, demeanor and the first ~600 characters of your bio) when it
  describes your character — in your own actions, and in another player's `/do`
  that names you. Your bio is safety-checked first; the sheet's **Narrator** line
  says whether it is in use. Description only: a profile never changes the game.
- `/look who:<character>` — look over another character in your place: their
  profile, plus more the better you **know them** (how they seem, a hint of
  wealth, their gear). Knowing is per pair: it grows with your own lines where
  they are (one way), with gifts and trades by what they're worth (both ways),
  and with looks. One who knows you better than you know them notices you
  looking.

### Character posts (setup)
On by default (players can each turn it off):
1. Whoever runs the bot switches on the **Message Content Intent** in the
   Developer Portal (Bot → Privileged Gateway Intents), then restarts it. Until
   then Discord refuses the bot's request for message text: the bot starts
   anyway, with character posts off, and its log says why. To leave them off on
   purpose, set `CHARACTER_POSTS=false`. (A bot in 100 or more servers needs
   Discord's approval for that intent.)
2. The bot needs **Manage Webhooks** and **Manage Messages** in game channels —
   both are in the permissions integer `361716870208`. (Manage Webhooks lets the
   bot create webhooks, which can post under any name; the bot only uses its own
   one per channel, named "Character posts", and never pings anyone.)
3. A GM can turn it off for a server: `/gm config character-posts enabled:false`.
   Each player can turn it off from their sheet. `/gm player clear-portrait` removes a portrait,
   which shows publicly on posts.

Who posted what is kept for 180 days, then forgotten (the posts stay).

### GM tools
`/gm link add|remove|list`, `/gm travel seconds`, `/gm species add|remove`,
`/gm player restore`, `/gm player backup`. World lore for the narrator:
`/ai lore template` (a starter file), `/ai lore set file:` (checked before it is
saved), `/ai lore show`, `/ai lore clear`.

### Weather (Phase 2A)

Locations can have a **biome**; biome'd locations get live weather that changes on
an interval (default 15 min) via a per-biome Markov model — locale-appropriate
(deserts get sandstorms, not snow). Weather affects travel: the **worst of your
origin and destination** conditions applies (storms slow you; some conditions block
travel entirely). Each condition also carries combat/loot modifiers used by later
phases.

**GM setup**
- `/gm weather seed-defaults` — create a starter catalog (temperate + arctic biomes).
- `/gm weather climate planet:<name> biome:<biome>` — default biome for that planet's
  locations as they're created.
- `/gm weather terraform location:<channel> biome:<biome>` — set/change one location's
  biome; `/gm weather terraform-planet` for a whole planet.
- `/gm condition add ...`, `/gm biome add|condition|transition ...` — author your own.
- `/gm weather interval seconds:<n>` (applies immediately) and
  `/gm weather announce-ttl seconds:<n>` tune the cadence and announcement lifetime
  (config keys `weather_interval_seconds` default 900, `weather_announcement_ttl_seconds` default 600).
  Each server runs its own cadences.

**Players**
- `/weather` — current conditions and travel effect where you stand.
- A pinned weather embed in each location updates in place; transient announcements
  post when the weather shifts and auto-delete after the TTL.

### Map (Phase 2B)

`/map` shows your private, fog-of-war map by DM (or ephemerally if your DMs are
closed). You only know locations you've **discovered**: arriving anywhere reveals
that location and its immediate neighbors, permanently. The map is grouped by planet,
marks where you are, and shows weather-adjusted travel times for places you can reach
right now (or "blocked by weather").

Weather affects how clearly you can read a place: a location whose current weather has
a low `discovery_modifier` shows as "conditions unknown" until conditions improve. GMs
tune the cutoff with `/gm map detail-threshold value:<0..1>` (default 0.5).

### Off-world Transit — Starports (Phase 2C)

Long trips use scheduled **shuttles** instead of `/move`. Mark a location as a
**starport** and its shuttle automatically serves **all other starports** — no
routes to define. Each departure the shuttle goes to the next starport in
rotation, so over time it connects everywhere.

1. `/move` to a **starport**.
2. Each starport has one pinned **Departures** board, edited in place: the next
   destination, when boarding opens and when it departs. Nothing new is posted
   when a shuttle boards. Press **🚀 Book a seat** any time: on the boarding
   shuttle if there is one, else on the next (press again to cancel; the reply
   is private; one seat at a time). You must be at the starport when it leaves,
   or the seat is lost.
3. At departure, everyone still at the starport with a seat is sealed into the
   shuttle channel — roleplay en route.
4. On arrival the bot moves you to the destination starport.

Empty departures are silent. While aboard, `/map` shows your flight and `/move` is
disabled. Shuttles are restart-safe. Want to skip the wait? `/charter` your own
ship straight to any other starport (Phase 3F).

**GM setup:** `/gm starport add location:<chan> vehicle:<channel> [duration:<sec>]
[interval:<sec>] [boarding-window:<sec>]` (interval must exceed duration +
boarding-window; defaults 60/300/60). Also `/gm starport list`,
`/gm starport remove location:<chan>`, `/gm starport cost location:<chan> fuel:<n>`
(charter fuel cost from there), and `/gm starport depart location:<chan>` (open
boarding now, for testing). The bot posts and pins each starport's board itself
(**Pin Messages** lets it pin; without it the board still works, unpinned).
Removing a starport deletes its board.

### Starting & Prison (Phase 2D)

New characters begin **imprisoned**: `/register` drops them in a random **cell** on the
**prison planet**. While imprisoned they can `/move` only within the prison planet and
can't board shuttles. A GM frees a character with `/gm player release player:<user>`,
opening the full world. With no prison configured, characters start at the single free
spawn instead.

**GM setup:** `/gm prison planet planet:<name>`, `/gm prison cell-add location:<channel>`
(repeat for each cell), `/gm prison list`, and `/gm player release player:<user>`.

### Items & Inventory (Phase 3A)

Items come in two flavors: **fungible** (stackable, e.g. ore, fuel) and **unique**
(one-of-a-kind instances that carry a history). Use `/inventory` to see what you hold,
`/drop` to leave an item at your current location, and `/pickup` to take one that's
lying there (both ask how many, or take `amount:`).

Everything has a **weight**, and a character carries up to **200 kg + 2 kg per point of
Energy** (300 kg for a new one). What a harvest or a hunt brings in over that is left on the
ground for anyone; buying, crafting, gifts and trades that don't fit are refused with nothing
spent.

**GM setup:** `/gm item define id:<id> name:<name> [rarity] [value] [kind]
[unique] [weight:<kg>] [description]` (1 kg if not set; a redefine keeps what you leave out),
`/gm item carry-limit [base:<kg>] [per-energy:<kg>]`, `/gm item list`, `/gm item remove item:<id>`, and
`/gm item give|take player:<user> item:<id> [qty]`. `kind:fuel` marks the fuel used by
future starship travel; `value` feeds the future market.

### Resource Gathering (Phase 3B)

Locations yield materials based on their **biome**. Use `/mine` or `/gather` to start a
timed harvest at your current location — it runs on its own and deposits your haul when it
finishes, so you don't have to sit and repeat it. If several players work the same spot,
each settle window's yield is **split evenly among whoever is active then** — so staying
longer (across more windows) earns more. Bad weather means a smaller haul.
Moving away ends your session early but you keep what you'd collected so far.

**GM setup:** `/gm resource set biome:<b> item:<id> method:<mine|gather> max:<n> regen:<n>
extraction:<n> duration:<seconds>` (item must already exist via `/gm item define`),
`/gm resource list [biome]`, `/gm resource remove biome:<b> item:<id>`, and
`/gm node set location:<chan> item:<id> amount:<n>` to override a pool. Tune the completion
sweep with the `mining_tick_seconds` config (default 15).

### Transfer, Trade & Theft (Phase 3C)

When you're in the same place as another player you can move items between you. `/give`
hands someone one of your items outright. `/trade` proposes a barter — you offer an item
and name what you want in return; they get an Accept/Decline prompt, and the swap only
happens (atomically) if both of you still hold the goods. `/steal` is a gamble: it may
succeed (you get to rifle through their belongings and take one thing) or you get **caught**
— a public scene that marks you for the future law system. Caught or not, you can't try
again until your cooldown passes.

**GM setup:** `/gm steal chance:<0..1>` sets the base success rate (default 0.5);
`/gm steal cooldown seconds:<n>` sets the per-thief cooldown (default 300). Provenance of
unique items (`given`/`traded`/`stolen`) is recorded in their history.

### Crafting (Phase 3D)

Turn materials into goods. `/craft` shows the recipes you can make at your current location
(some recipes need a particular kind of place — a forge, say); pick one and, if you have the
inputs, it's consumed and the result lands in your inventory instantly. Unique results keep a
provenance history.

**GM setup:** `/gm recipe set id:<id> name:<name> [biome:<b>]`, then
`/gm recipe add-input recipe:<id> item:<id> qty:<n>` and
`/gm recipe add-output recipe:<id> item:<id> qty:<n>` to define the inputs/outputs
(items must already exist via `/gm item define`). `/gm recipe list` shows them;
`/gm recipe remove recipe:<id>` deletes a recipe.

### Economy & Market (Phase 3E)

Credits are the coin of the realm. Check yours with `/balance`. At a location that has a shop,
`/buy` lists what's for sale (with price and stock) and `/sell` lists what you're carrying that
the shop will take. Shops hold limited stock that **restocks over time**, and what you sell
them goes back on their shelves. Buying costs more than selling pays, so you can't get rich
shuffling goods in and out.

**GM setup:** `/gm shop set location:<chan> item:<id> max:<n> restock:<n> [buy:<n>] [sell:<n>]`
(omit a price to derive it from the item's value; set it to 0 to disable that direction; items
must be fungible). `/gm shop list location:<chan>`, `/gm shop remove location:<chan> item:<id>`,
`/gm shop markup value:<n>` / `/gm shop payout value:<n>` for the global margins, and
`/gm player grant player:<user> amount:<n>` to hand out (or remove) credits.

### Starships & Charter (Phase 3F)

Own a starship and carry fuel, and you don't have to wait for the rotating shuttle. From a
starport, `/charter` flies your own ship straight to **any other starport** on demand — pick a
destination (and which ship, if you have several) and it departs immediately, burning fuel
scaled by your ship's efficiency and arriving sooner the faster your ship. The public shuttle
is still free; only flying your own ship costs fuel.

Each ship also has a **hold** (10,000 kg unless a GM sets it). At any starport, `/cargo load` and
`/cargo unload` move things between your pack and your ship (one item, or everything that fits),
and `/cargo view` lists the hold from anywhere. The cargo stays with the ship, whoever ends up with it,
and `/charter` burns fuel from the hold before your pack.

**GM setup:** define ship types with `/gm ship spec item:<id> fuel-mult:<n> speed-mult:<n> [hold:<kg>]`
(the item must be `kind=ship` and `unique`; `/gm ship list` shows them); set the fuel item with
`/gm charter fuel-item item:<id>`; set a starport's base charter cost with
`/gm starport cost location:<chan> fuel:<n>`. Ships and fuel are ordinary items — sell them in
shops, craft them, or trade them.

### Death & Corpses (Phase 4A-1)

When a character dies, everything they were carrying is left on their **corpse** where they
fell, and they respawn empty at the medbay (a GM-set respawn point). Anyone who reaches the
corpse can `/loot` it — so trek back for your own gear before a rival strips it. (Encounters
in a later slice are what actually kill you; for now a GM can.)

**GM setup:** `/gm config respawn location:<chan>` sets where the dead reappear (falls back to
the spawn location); `/gm player kill player:<user>` kills a player (useful for testing). Corpses
persist until looted empty.

### Encounters (Phase 4A-2)

The wilds are dangerous. `/hunt` takes on a monster and `/pillage` raids a ruin at your
location (what's available depends on the biome). Win and you take loot; lose and you might
barely escape — or **die**, leaving your corpse (and everything on it) where you fell while you
respawn at the medbay. Monsters and ruins are a limited, slowly-replenishing supply, so a
picked-over area needs time to recover.

**GM setup:** `/gm encounter set id:<> biome:<> name:<> kind:<monster|ruin> success:<0..1>
death:<0..1> max:<n> regen:<n>`, `/gm encounter loot encounter:<id> item:<id> chance:<0..1>
qty:<n>` (item must exist), `/gm encounter list [biome]`, `/gm encounter remove id:<id>`, and
`/gm spawn set location:<chan> encounter:<id> count:<n>` to seed/override a pool. Harsher weather
(higher `combat_modifier`) lowers win chances. Configure a respawn point first (`/gm config
respawn`) so death works.

### Law & Policing (Phase 4B)

Crime has consequences. Getting **caught stealing** marks you **wanted**, and any
co-located player can **`/accuse`** another of a crime. While wanted you can't
board shuttles and shops refuse to deal with you (but you can still
`/charter` your own ship to flee). Any co-located player may **`/apprehend`** a
wanted character — a lawful kill that sends them to a corpse + respawn without
flagging the apprehender. Clear your name by waiting out the timer, being
apprehended, or paying a fine with **`/payfine`** (split between the victim and a
sink). **`/wanted`** shows who's wanted. A subtle Discord role mirrors the status.

**GM setup:** `/gm config wanted-role role:<role>` (place it **below** the bot's
highest role; the bot needs Manage Roles), plus `/gm config wanted-duration`,
`wanted-fine`, `restitution-pct`, and `/gm player set-wanted|clear-wanted`.

### Data & reliability
- **One SQLite file per Discord server** under `DATABASE_DIR` (default `data`):
  `data/guild-<server-id>.db`. Each server is an isolated world. Back up by
  copying the `data` folder, or per-server with `/gm player backup`. (A legacy
  single `data/world.db` is adopted automatically on first startup when the bot
  is in exactly one server.)
- Per-guild errors are reported to that server's configured error channel;
  process-level errors go to the logs. The bot keeps running on operational errors.
- In containers the bot restarts automatically (compose `restart: unless-stopped`);
  on startup it reconciles in-flight travel, locations (incl. channels
  added/renamed/deleted while offline), weather, and the wanted role.
