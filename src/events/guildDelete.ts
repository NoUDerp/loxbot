import { Events, type Guild } from 'discord.js';
import { stopGuildSchedules } from '../discord/guildSchedules.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** When the bot leaves a server, stop that guild's background timers. */
const guildDelete: BotEvent = {
  name: Events.GuildDelete,
  async execute(...args: unknown[]) {
    const guild = args[0] as Guild;
    stopGuildSchedules(guild.id);
  },
};

export default guildDelete;
