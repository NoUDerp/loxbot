import { ChannelType, Events, type GuildChannel, type TextChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { hideChannel } from '../discord/visibility.js';
import { getLocation } from '../db/repositories/locations.js';
import { syncChannelCreated, syncChannelRenamed } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

const channelUpdate: BotEvent = {
  name: Events.ChannelUpdate,
  async execute(...args: unknown[]) {
    const next = args[1] as GuildChannel;
    if (next.type !== ChannelType.GuildText) return;
    const tc = next as unknown as TextChannel;
    const db = getDb();
    if (getLocation(db, tc.id)) {
      const res = syncChannelRenamed(db, {
        id: tc.id,
        parentId: tc.parentId,
        name: tc.name,
      });
      if (!res.ok && res.reason) {
        await reportError(tc.client, db, 'channelUpdate', new Error(res.reason));
      }
      return;
    }
    // A channel newly moved into a world category registers as a location.
    const res = syncChannelCreated(db, {
      id: tc.id,
      parentId: tc.parentId,
      name: tc.name,
      now: Date.now(),
    });
    if (res.registered) await hideChannel(tc);
  },
};

export default channelUpdate;
