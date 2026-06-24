import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { reportError } from '../discord/errorReporter.js';
import { getDb } from '../db/connection.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { getPlanetClimate } from '../db/repositories/planetClimates.js';
import { setLocationBiome } from '../db/repositories/locations.js';
import { syncChannelCreated } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** Resolve the name of a channel's parent category (the "planet"). */
async function parentName(channel: GuildChannel): Promise<string | undefined> {
  if (!channel.parentId) return undefined;
  const cached = channel.parent?.name;
  if (cached) return cached;
  const fetched = await channel.guild.channels.fetch(channel.parentId).catch(() => null);
  return fetched?.name ?? undefined;
}

const channelCreate: BotEvent = {
  name: Events.ChannelCreate,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const db = getDb(channel.guildId);
    const planetName = await parentName(channel);
    const res = syncChannelCreated(db, {
      id: channel.id,
      parentId: channel.parentId,
      name: channel.name,
      planetName,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(channel);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(channel, gmRoleId);
      if (res.planet) {
        const climate = getPlanetClimate(db, res.planet);
        if (climate) setLocationBiome(db, channel.id, climate);
      }
    } else if (res.reason) {
      await reportError(channel.client, db, 'channelCreate', new Error(res.reason));
    }
  },
};

export default channelCreate;
