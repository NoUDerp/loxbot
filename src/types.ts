import type {
  ChatInputCommandInteraction,
  Client,
  Collection,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
} from 'discord.js';

/** A single slash command: its definition plus the handler that runs it. */
export interface Command {
  data: SlashCommandBuilder | SlashCommandOptionsOnlyBuilder;
  execute: (interaction: ChatInputCommandInteraction) => Promise<void> | void;
}

/** Client extended with the in-memory command registry. */
export interface BotClient extends Client {
  commands: Collection<string, Command>;
}

import type DatabaseConstructor from 'better-sqlite3';
export type Db = DatabaseConstructor.Database;
