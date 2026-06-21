import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { syncChannelCreated, syncChannelRenamed } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelUpdate: BotEvent = {
  name: Events.ChannelUpdate,
  async execute(...args: unknown[]) {
    const next = args[1] as GuildChannel;
    if (next.type !== ChannelType.GuildText) return;
    const db = getDb();
    if (getLocation(db, next.id)) {
      const res = syncChannelRenamed(db, {
        id: next.id,
        parentId: next.parentId,
        name: next.name,
      });
      if (!res.ok && res.reason) {
        await reportError(next.client, db, 'channelUpdate', new Error(res.reason));
      }
      return;
    }
    // A channel newly moved into a world category registers as a location.
    const res = syncChannelCreated(db, {
      id: next.id,
      parentId: next.parentId,
      name: next.name,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(next);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(next, gmRoleId);
    }
  },
};

export default channelUpdate;
