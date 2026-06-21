import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { reportError } from '../discord/errorReporter.js';
import { getDb } from '../db/connection.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { getPlanetClimate } from '../db/repositories/planetClimates.js';
import { setLocationBiome } from '../db/repositories/locations.js';
import { parseLocationName } from '../lib/ids.js';
import { syncChannelCreated } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelCreate: BotEvent = {
  name: Events.ChannelCreate,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const db = getDb();
    const res = syncChannelCreated(db, {
      id: channel.id,
      parentId: channel.parentId,
      name: channel.name,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(channel);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(channel, gmRoleId);
      const parsed = parseLocationName(channel.name);
      const climate = parsed ? getPlanetClimate(db, parsed.planet) : undefined;
      if (climate) setLocationBiome(db, channel.id, climate);
    } else if (res.reason) {
      await reportError(channel.client, db, 'channelCreate', new Error(res.reason));
    }
  },
};

export default channelCreate;
