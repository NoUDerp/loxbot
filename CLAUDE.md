# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

loxbot is an extensible Discord bot built with discord.js v14 and TypeScript (ESM, strict). Commands and gateway events are auto-discovered from the filesystem, so the codebase grows by adding files rather than wiring them up by hand.

## Commands

- `npm run dev` — run the bot in watch mode (`tsx watch src/index.ts`)
- `npm run build` — compile to `dist/`
- `npm start` — run the compiled bot
- `npm test` — run the Vitest suite (`npm run test:watch` for watch mode)
- `npm run lint` — ESLint (flat config, `eslint.config.js`)
- `npm run deploy` — manual one-shot to register slash commands. Usually unnecessary: the bot **auto-registers commands on startup** (see Architecture).

## Architecture

The bot is wired together at startup by `src/index.ts`:

1. A discord.js `Client` is created and cast to `BotClient` (which adds a `commands` Collection).
2. `loadCommands()` (`src/lib/loadCommands.ts`) reads every module in `src/commands/`, expects a **default export** of `{ data, execute }` (the `Command` interface in `src/types.ts`), and registers it in `client.commands` keyed by command name.
3. `loadEvents()` (`src/lib/loadEvents.ts`) reads every module in `src/events/`, expects a **default export** of `{ name, once?, execute }` (`BotEvent`), and attaches it via `client.on`/`client.once`.

At runtime, `src/events/interactionCreate.ts` is the command router: it looks up the incoming command in `client.commands` and calls its `execute`, with centralized error handling (it also rejects DM usage so commands always have a guild). On the `ready` event, `src/discord/commandSync.ts` **auto-registers** the command set with Discord (only when it changed since last startup), so `npm run deploy`/`src/deploy-commands.ts` is just an optional manual fallback.

Auto-discovery convention: every file in `commands/` and `events/` MUST have a default export of the expected shape, or the loader logs a warning and skips it.

**Multi-guild & per-guild databases:** the bot serves multiple Discord servers, each with its own isolated SQLite world. `src/db/connection.ts` `getDb(guildId)` lazily opens `<DATABASE_DIR>/guild-<id>.db`; every command/event resolves the DB from its guild (`interaction.guildId`, or the channel/member's guild). On `ready` (and `guildCreate`), `src/discord/guildSetup.ts` reconciles each guild's world and `src/discord/guildSchedules.ts` starts that guild's background ticks on its own configured cadences; `guildDelete` stops them.

**World model:** a GM marks a Discord **category** as a planet (`/gm world add-planet`); every text channel inside it is a location (planet = category name, place = channel name, both slugified — no naming convention required). Channel/category create/rename/delete events keep locations in sync; `src/discord/locationReconcile.ts` self-heals on startup.

## Key conventions

- **ESM + NodeNext**: relative imports must include the `.js` extension (e.g. `import { env } from './lib/env.js'`) even though the source is `.ts`. This is required by the module resolution config.
- **Config**: all environment access goes through `src/lib/env.ts`, which validates required vars (`DISCORD_TOKEN`, `CLIENT_ID`) at import time and throws a clear error if missing. Add new config there rather than reading `process.env` directly. `GUILD_ID` is optional — when set, commands register instantly to that one guild (good for dev on one server); leave it empty for global registration across multiple servers. `DATABASE_DIR` (default `data`) is the directory of the per-guild DB files. **Per-world settings** (spawn, weather, etc.) are stored in each guild's DB via `src/db/repositories/config.ts`, not env.
- **Adding a command**: create `src/commands/<name>.ts` with a default-exported `Command`. It's auto-discovered at startup and auto-registered with Discord on the next launch (the command-set hash changed). No manual deploy step needed.
