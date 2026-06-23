import { ChannelType, Events, type CategoryChannel, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import { getGmRoleId, getWorldCategoryIds } from '../db/repositories/config.js';
import { getLocation, setLocationBiome } from '../db/repositories/locations.js';
import { getPlanetClimate } from '../db/repositories/planetClimates.js';
import { syncChannelCreated, syncChannelRenamed } from '../world/locationSync.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** Resolve the name of a channel's parent category (the "planet"). */
async function parentName(channel: GuildChannel): Promise<string | undefined> {
  if (!channel.parentId) return undefined;
  const cached = channel.parent?.name;
  if (cached) return cached;
  const fetched = await channel.guild.channels.fetch(channel.parentId).catch(() => null);
  return fetched?.name ?? undefined;
}

const channelUpdate: BotEvent = {
  name: Events.ChannelUpdate,
  async execute(...args: unknown[]) {
    const next = args[1] as GuildChannel;
    const db = getDb();

    // Renaming a planet (category) re-plans every location inside it.
    if (next.type === ChannelType.GuildCategory) {
      if (!getWorldCategoryIds(db).includes(next.id)) return;
      const category = next as CategoryChannel;
      for (const child of category.children.cache.values()) {
        if (child.type !== ChannelType.GuildText) continue;
        if (!getLocation(db, child.id)) continue;
        syncChannelRenamed(db, { id: child.id, parentId: next.id, name: child.name, planetName: next.name });
      }
      return;
    }

    if (next.type !== ChannelType.GuildText) return;
    const planetName = await parentName(next);

    // Existing location: a rename updates its place (and planet if it moved).
    if (getLocation(db, next.id)) {
      const res = syncChannelRenamed(db, { id: next.id, parentId: next.parentId, name: next.name, planetName });
      if (!res.ok && res.reason) {
        await reportError(next.client, db, 'channelUpdate', new Error(res.reason));
      }
      return;
    }

    // A channel newly moved into a marked category registers as a location.
    const res = syncChannelCreated(db, {
      id: next.id,
      parentId: next.parentId,
      name: next.name,
      planetName,
      now: Date.now(),
    });
    if (res.registered) {
      await hideChannel(next);
      const gmRoleId = getGmRoleId(db);
      if (gmRoleId) await grantRoleView(next, gmRoleId);
      if (res.planet) {
        const climate = getPlanetClimate(db, res.planet);
        if (climate) setLocationBiome(db, next.id, climate);
      }
    }
  },
};

export default channelUpdate;
