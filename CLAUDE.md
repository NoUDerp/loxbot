# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

loxbot is an extensible Discord bot built with discord.js v14 and TypeScript (ESM, strict). Commands and gateway events are auto-discovered from the filesystem, so the codebase grows by adding files rather than wiring them up by hand.

## Commands

- `npm run dev` — run the bot in watch mode (`tsx watch src/index.ts`)
- `npm run deploy` — register slash commands with Discord (run after adding/changing a command's `data`)
- `npm run build` — compile to `dist/`
- `npm start` — run the compiled bot
- `npm run lint` — ESLint

There is no test suite yet.

## Architecture

The bot is wired together at startup by `src/index.ts`:

1. A discord.js `Client` is created and cast to `BotClient` (which adds a `commands` Collection).
2. `loadCommands()` (`src/lib/loadCommands.ts`) reads every module in `src/commands/`, expects a **default export** of `{ data, execute }` (the `Command` interface in `src/types.ts`), and registers it in `client.commands` keyed by command name.
3. `loadEvents()` (`src/lib/loadEvents.ts`) reads every module in `src/events/`, expects a **default export** of `{ name, once?, execute }` (`BotEvent`), and attaches it via `client.on`/`client.once`.

At runtime, `src/events/interactionCreate.ts` is the command router: it looks up the incoming command in `client.commands` and calls its `execute`, with centralized error handling. `src/deploy-commands.ts` is a separate one-shot script (not part of the running bot) that pushes command definitions to Discord's REST API.

Auto-discovery convention: every file in `commands/` and `events/` MUST have a default export of the expected shape, or the loader logs a warning and skips it.

## Key conventions

- **ESM + NodeNext**: relative imports must include the `.js` extension (e.g. `import { env } from './lib/env.js'`) even though the source is `.ts`. This is required by the module resolution config.
- **Config**: all environment access goes through `src/lib/env.ts`, which validates required vars (`DISCORD_TOKEN`, `CLIENT_ID`) at import time and throws a clear error if missing. Add new config there rather than reading `process.env` directly. `GUILD_ID` is optional and, when set, scopes command registration to a single guild for instant dev iteration.
- **Adding a command**: create `src/commands/<name>.ts` with a default-exported `Command`, then run `npm run deploy`. Registration with Discord does not happen automatically on startup.
