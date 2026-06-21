import { ChannelType, Events, type GuildChannel, type TextChannel } from 'discord.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { reportError } from '../discord/errorReporter.js';
import { getDb } from '../db/connection.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { syncChannelCreated } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelCreate: BotEvent = {
  name: Events.ChannelCreate,
  async execute(...args: unknown[]) {
    const channel = args[0] as GuildChannel;
    if (channel.type !== ChannelType.GuildText) return;
    const tc = channel as unknown as TextChannel;
    const db = getDb();
    const res = syncChannelCreated(db, {
      id: tc.id,
      parentId: tc.parentId,
      name: tc.name,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(tc);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(tc, gmRoleId);
    } else if (res.reason) {
      await reportError(tc.client, db, 'channelCreate', new Error(res.reason));
    }
  },
};

export default channelCreate;
