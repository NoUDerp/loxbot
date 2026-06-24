import { ChannelType, Events, type GuildChannel } from 'discord.js';
import { getDb } from '../db/connection.js';
import { reportError } from '../discord/errorReporter.js';
import { grantRoleView, hideChannel } from '../discord/visibility.js';
import {
  getGmRoleId,
  getWorldCategoryIds,
  getPrisonPlanet,
  setPrisonPlanet,
} from '../db/repositories/config.js';
import { getLocation, setLocationBiome } from '../db/repositories/locations.js';
import { getPlanetClimate, setPlanetClimate } from '../db/repositories/planetClimates.js';
import { syncChannelCreated, syncChannelRenamed } from '../world/locationSync.js';
import { slugify } from '../lib/ids.js';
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
    const prev = args[0] as GuildChannel | undefined;
    const next = args[1] as GuildChannel;
    const db = getDb(next.guildId);

    // Renaming a planet (category) re-plans every location inside it and
    // migrates the name-keyed settings, so nothing it was configured for breaks.
    if (next.type === ChannelType.GuildCategory) {
      if (!getWorldCategoryIds(db).includes(next.id)) return;
      const oldSlug = prev?.name ? slugify(prev.name) : undefined;
      const newSlug = slugify(next.name);
      if (oldSlug === newSlug) return; // not a rename (e.g. permission edit)

      // Re-plan all child locations (fetch from Discord so none are missed).
      const all = await next.guild.channels.fetch().catch(() => null);
      for (const ch of all?.values() ?? []) {
        if (!ch || ch.parentId !== next.id || ch.type !== ChannelType.GuildText) continue;
        if (!getLocation(db, ch.id)) continue;
        syncChannelRenamed(db, { id: ch.id, parentId: next.id, name: ch.name, planetName: next.name });
      }

      // Migrate planet-name-keyed config from the old planet key to the new one.
      if (oldSlug) {
        if (getPrisonPlanet(db) === oldSlug) setPrisonPlanet(db, newSlug);
        const climate = getPlanetClimate(db, oldSlug);
        if (climate) setPlanetClimate(db, newSlug, climate);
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
