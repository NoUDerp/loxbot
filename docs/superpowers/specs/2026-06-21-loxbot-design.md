# loxbot — Design (v1)

**Date:** 2026-06-21

## Summary

A Discord chat bot written in TypeScript/Node, built as an extensible
slash-command foundation that can grow into AI chat, moderation, or games later.

## Stack

- `discord.js` v14
- TypeScript (strict), Node 18+ (developed on Node 22)
- `dotenv` for configuration
- `tsx` for dev watch mode
- ESLint for linting

## Architecture

- `src/index.ts` — entry point: creates the client, loads commands/events, logs in.
- `src/commands/` — one file per slash command, each exporting `{ data, execute }`.
  Dropped-in files are auto-discovered.
- `src/events/` — one file per Discord gateway event (`ready`, `interactionCreate`),
  auto-loaded the same way.
- `src/lib/` — shared helpers: command loader, event loader, env validation.
- `src/deploy-commands.ts` — standalone script that registers slash commands with
  Discord's REST API.
- `src/types.ts` — shared types (`Command`, the extended client).

v1 ships with `/ping` and `/help`.

## Configuration (`.env`)

- `DISCORD_TOKEN` — bot token (required)
- `CLIENT_ID` — application/client id (required for deploy)
- `GUILD_ID` — optional; when set, commands register to that guild instantly
  (used for development). When absent, commands register globally.

## Scripts

- `npm run dev` — run with `tsx watch`
- `npm run deploy` — register slash commands with Discord
- `npm run build` — compile TypeScript to `dist/`
- `npm start` — run the compiled bot
- `npm run lint` — ESLint

## Data flow

Discord gateway → `interactionCreate` event → command router looks up the command
by name in the client's command collection → `execute(interaction)` runs → replies.

## Extensibility

Adding a feature = adding a file in `src/commands/` or `src/events/`. Each command
and event is isolated and independently testable.
