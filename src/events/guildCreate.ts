import { Events, type Guild } from 'discord.js';
import { setupGuild } from '../discord/guildSetup.js';
import { startGuildSchedules } from '../discord/guildSchedules.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** When the bot joins a new server, set up that guild's world immediately. */
const guildCreate: BotEvent = {
  name: Events.GuildCreate,
  async execute(...args: unknown[]) {
    const guild = args[0] as Guild;
    try {
      await setupGuild(guild);
      startGuildSchedules(guild);
    } catch (error) {
      console.error(`guildCreate setup failed for ${guild.id}:`, error);
    }
  },
};

export default guildCreate;
