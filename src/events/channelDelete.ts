import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { getLocation } from '../db/repositories/locations.js';
import { syncChannelDeleted } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelDelete: BotEvent = {
  name: Events.ChannelDelete,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const db = getDb(channel.guildId);
    if (!getLocation(db, channel.id)) return;
    const { evacuated } = syncChannelDeleted(db, channel.id);
    await reportError(
      channel.client,
      db,
      'channelDelete',
      new Error(
        `Location "${channel.name}" was deleted and retired. ` +
          `${evacuated.length} player(s) moved to spawn. ` +
          `Recreate the channel or use /gm location restore.`,
      ),
    );
  },
};

export default channelDelete;
