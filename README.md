# loxbot

An extensible Discord bot built with [discord.js](https://discord.js.org/) and TypeScript.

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
   cp .env.example .env
   ```

   | Variable        | Required | Notes                                                              |
   | --------------- | -------- | ------------------------------------------------------------------ |
   | `DISCORD_TOKEN` | yes      | Bot token from the Developer Portal.                               |
   | `CLIENT_ID`     | yes      | Application/client ID.                                             |
   | `GUILD_ID`      | no       | Set for instant command registration in one server during dev.    |

3. Register slash commands with Discord:

   ```bash
   npm run deploy
   ```

4. Run the bot:

   ```bash
   npm run dev      # watch mode
   ```

## Scripts

| Script           | Description                                  |
| ---------------- | -------------------------------------------- |
| `npm run dev`    | Run with live reload (`tsx watch`).          |
| `npm run deploy` | Register slash commands with Discord.        |
| `npm run build`  | Compile TypeScript to `dist/`.               |
| `npm start`      | Run the compiled bot from `dist/`.           |
| `npm run lint`   | Lint with ESLint.                            |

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

Run `npm run deploy` afterwards so Discord knows about the new command.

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
