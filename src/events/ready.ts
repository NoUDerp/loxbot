import { Events, type Client } from 'discord.js';
import { getDb, migrateLegacyDb } from '../db/connection.js';
import { syncCommands } from '../discord/commandSync.js';
import { setupGuild } from '../discord/guildSetup.js';
import { postModFeed } from '../discord/aiIdentity.js';
import { setSafetyAlertSink } from '../ai/safety/alerts.js';
import { startGuildSchedules } from '../discord/guildSchedules.js';
import type { BotClient } from '../types.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true> & BotClient;
    console.log(`✅ Logged in as ${client.user.tag} (${client.guilds.cache.size} guild(s))`);

    // The Safety reports to each server's mod-feed.
    setSafetyAlertSink((db, text) => postModFeed(client, db, text));

    // Slash commands are application-level; register once, hashed in a meta DB.
    await syncCommands(client, getDb('_meta'));

    // Per-guild world setup + background timers, each against its own database
    // and reading that guild's own interval config.
    for (const guild of client.guilds.cache.values()) {
      // One-time adoption of a legacy single-world DB (only safe with one guild).
      if (client.guilds.cache.size === 1) migrateLegacyDb(guild.id);
      try {
        await setupGuild(guild);
        startGuildSchedules(guild);
      } catch (error) {
        console.error(`startup setup failed for guild ${guild.id}:`, error);
      }
    }
  },
};

export default ready;
