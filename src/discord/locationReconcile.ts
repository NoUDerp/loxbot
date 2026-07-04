import { ChannelType, type CategoryChannel, type Client } from 'discord.js';
import {
  getGmRoleId,
  getWorldCategoryIds,
  getPrisonPlanet,
  setPrisonPlanet,
  getPrisonCells,
} from '../db/repositories/config.js';
import { getLocation, listActiveLocations, setLocationBiome } from '../db/repositories/locations.js';
import { getPlanetClimate } from '../db/repositories/planetClimates.js';
import { listAllRoutes } from '../db/repositories/routes.js';
import { syncChannelCreated, syncChannelDeleted } from '../world/locationSync.js';
import { grantRoleView, hideChannel } from './visibility.js';
import type { Db } from '../types.js';

/**
 * On startup, bring locations in line with Discord for every marked planet
 * (category): register channels that were added while the bot was offline, and
 * re-plan existing locations to the category's current name — self-healing any
 * category or channel rename that happened during downtime (the channelUpdate
 * event only fires while the bot is running). Also realign prison_planet with
 * the actual prison cells in case the prison category was renamed offline.
 *
 * Channels DELETED while offline are retired too (players there are evacuated
 * to spawn), matching the channelDelete event — but only when the full channel
 * list fetched cleanly, so a transient fetch failure can't wrongly wipe
 * locations.
 */
export async function reconcileLocations(client: Client, db: Db): Promise<void> {
  const gmRoleId = getGmRoleId(db);

  for (const catId of getWorldCategoryIds(db)) {
    const cat = await client.channels.fetch(catId).catch(() => null);
    if (!cat || cat.type !== ChannelType.GuildCategory) continue;
    const category = cat as CategoryChannel;
    const channels = await category.guild.channels.fetch().catch(() => null);
    for (const ch of channels?.values() ?? []) {
      if (!ch || ch.parentId !== catId || ch.type !== ChannelType.GuildText) continue;
      const res = syncChannelCreated(db, {
        id: ch.id,
        parentId: catId,
        name: ch.name,
        planetName: category.name,
        now: Date.now(),
      });
      if (res.registered) {
        await hideChannel(ch);
        if (gmRoleId) await grantRoleView(ch, gmRoleId);
        if (res.planet) {
          const climate = getPlanetClimate(db, res.planet);
          if (climate) setLocationBiome(db, ch.id, climate);
        }
      }
    }
  }

  // Retire locations whose channel was deleted while offline. Only act when the
  // full channel list fetched cleanly for every guild, so a transient fetch
  // failure can't wrongly retire/evacuate.
  const existing = new Set<string>();
  let fetchFailed = false;
  for (const guild of client.guilds.cache.values()) {
    const chans = await guild.channels.fetch().catch(() => null);
    if (!chans) {
      fetchFailed = true;
      continue;
    }
    for (const id of chans.keys()) existing.add(id);
  }
  if (!fetchFailed) {
    for (const loc of listActiveLocations(db)) {
      if (!existing.has(loc.id)) syncChannelDeleted(db, loc.id);
    }
  }

  // Keep prison_planet consistent with its cells (handles an offline rename).
  const prison = getPrisonPlanet(db);
  if (prison) {
    for (const cellId of getPrisonCells(db)) {
      const loc = getLocation(db, cellId);
      if (loc?.state === 'active') {
        if (loc.planet !== prison) setPrisonPlanet(db, loc.planet);
        break;
      }
    }
  }

  // Warn about planets whose active locations have no travel edges (post-migration hint).
  const edges = listAllRoutes(db).filter((r) => r.state === 'open');
  const linked = new Set<string>();
  for (const e of edges) { linked.add(e.a_id); linked.add(e.b_id); }
  const planetsWithoutEdges = new Map<string, number>();
  for (const loc of listActiveLocations(db)) {
    if (!linked.has(loc.id)) {
      planetsWithoutEdges.set(loc.planet, (planetsWithoutEdges.get(loc.planet) ?? 0) + 1);
    }
  }
  for (const [planet, count] of planetsWithoutEdges) {
    console.warn(`[locations] ${count} location(s) on planet "${planet}" have no travel edges — add them with /gm link add.`);
  }
}
