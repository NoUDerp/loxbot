import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  ChannelType,
  type GuildChannel,
  type GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import {
  addPrisonCell,
  addWorldCategory,
  getWorldCategoryIds,
  getPrisonCells,
  getPrisonPlanet,
  getGmRoleId,
  removeWorldCategory,
  removePrisonCell,
  setConfig,
  setErrorChannelId,
  setGmRoleId,
  setPrisonPlanet,
  setFuelItemId,
  setSpawnLocationId,
  setStealChance,
  setStealCooldownSeconds,
  setRespawnLocationId,
  setShopBuyMarkup,
  setShopSellPayout,
  setTravelSeconds,
  setWantedRoleId,
  setWantedDurationMs,
  setWantedFine,
  setWantedRestitutionPct,
  getWantedFine,
  setOrientationChannelId,
  getTraitOptions,
  setTraitOptions,
  getGamblingLocationIds,
  addGamblingLocation,
  removeGamblingLocation,
  setHouseEdge,
  setDripAmount,
  setDripCapPerWindow,
  setDripWindowSeconds,
  setWorldAiName,
  getWorldAiName,
  setBotName,
  setMudAiName,
  setModFeedChannelId,
  isCharacterPostsEnabled,
  setCharacterPostsEnabled, getCarryLimitKg, setCarryLimitKg } from '../db/repositories/config.js';
import { getShopItem, listShopItems, removeShopItem, upsertShopItem } from '../db/repositories/shopItems.js';
import { releasePlayer } from '../world/prison.js';
import { postOrientationButton } from '../discord/orientation.js';
import { killPlayer } from '../world/death.js';
import { markWanted, clearWanted, isWanted } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import {
  removeBiome, setBiomeCondition, setTransition, upsertBiome,
} from '../db/repositories/biomes.js';
import { removeCondition, upsertCondition } from '../db/repositories/weatherConditions.js';
import { getPlanetClimate, setPlanetClimate } from '../db/repositories/planetClimates.js';
import { syncChannelCreated } from '../world/locationSync.js';
import { startGuildSchedules } from '../discord/guildSchedules.js';
import { getLocationWeather, setLocationWeather } from '../db/repositories/locationWeather.js';
import { getLocation, setLocationBiome, listActiveLocations, listActiveLocationsByPlanet, restoreLocation } from '../db/repositories/locations.js';
import { initialCondition } from '../world/weather.js';
import { addBalance, getPlayer, setCharacterProfile, setPlayerLocation } from '../db/repositories/players.js';
import { upsertEdge, deleteEdge, listAllRoutes } from '../db/repositories/routes.js';
import { addSpecies, removeSpecies } from '../db/repositories/species.js';
import { deleteTransit } from '../db/repositories/transits.js';
import { createRoute, getRoute, listStarports, removeRoute, setNextDeparture, setRouteCharterFuelCost } from '../db/repositories/transitRoutes.js';
import { clearPassengers, deleteFlight, getFlight } from '../db/repositories/flights.js';
import { clearBookings } from '../db/repositories/shuttleBookings.js';
import { buildTransitDeps } from '../discord/transitDeps.js';
import { tickTransit } from '../world/transit.js';
import { hideChannel, grantRoleView } from '../discord/visibility.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { buildWeatherDeps } from '../discord/weatherDeps.js';
import { recordDiscovery } from '../world/discovery.js';
import { defineItem, getItemDef, listItemDefs, removeItemDef } from '../db/repositories/itemDefs.js';
import { listBiomeResources, removeBiomeResource, setBiomeResource } from '../db/repositories/biomeResources.js';
import { listBiomeEncounters, removeBiomeEncounter, setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { removeEncounterLoot, setEncounterLoot } from '../db/repositories/encounterLoot.js';
import { upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { listRecipes, removeRecipe, setRecipe } from '../db/repositories/recipes.js';
import { removeRecipeItems, setRecipeItem } from '../db/repositories/recipeItems.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { settleItemType } from '../world/cargo.js';
import { carryLimit, kg, toGrams, weightOf } from '../world/carry.js';
import { giveItem, takeItem } from '../world/inventory.js';
import { getShipSpec, listShipSpecs, setShipSpec } from '../db/repositories/shipSpecs.js';
import { cancelSession } from '../world/mining.js';
import { setConsumableEffect } from '../db/repositories/mood.js';
import { feedWho, postModFeed, syncBotNickname } from '../discord/aiIdentity.js';
import { aiSpendToday, narrationClientStatus } from '../ai/llmClient.js';
import { isAiPaused } from '../ai/safety/strikes.js';
import {
  getAiBlockedPlayers, getNarrationDailyCap, getNarrationPlayerHourly, getNarrationUsage, isNarrationEnabled,
  playerDailyShare, SCENE_LINES_MAX, sceneLinesStatus, setAiBlocked, setNarrationDailyCap, setNarrationEnabled,
  setNarrationPlayerHourly, setSceneLineCount,
} from '../ai/narration.js';
import { formatUsd } from '../ai/spend.js';
import { readsMessages } from '../lib/intents.js';
import { splitForDiscord } from '../world/mapView.js';
import type { Command, Db } from '../types.js';
import { removeBoard } from '../discord/departuresBoard.js';
import { arrivalLine } from '../world/movement.js';
import { plainName } from '../lib/plainName.js';
import { summarize } from '../lib/changeSummary.js';

export function makeRouteId(hubId: string, destId: string): string {
  return `${hubId}:${destId}`;
}

export function isGm(member: GuildMember, db: Db): boolean {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  const gmRole = getGmRoleId(db);
  return gmRole != null && member.roles.cache.has(gmRole);
}

export function runBackup(db: Db, dir: string, now: number): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `world-${now}.db`);
  db.prepare('VACUUM INTO ?').run(path);
  return path;
}

export function seedDefaultWeather(db: Db): void {
  const conditions = [
    { name: 'clear', emoji: '☀️', travel_multiplier: 1.0, blocks_travel: 0 as const, combat_modifier: 1.0, loot_modifier: 1.0, discovery_modifier: 1.0, description: 'Clear skies.' },
    { name: 'rain', emoji: '🌧️', travel_multiplier: 1.3, blocks_travel: 0 as const, combat_modifier: 1.0, loot_modifier: 1.0, discovery_modifier: 0.9, description: 'Steady rain.' },
    { name: 'storm', emoji: '⛈️', travel_multiplier: 2.0, blocks_travel: 0 as const, combat_modifier: 1.2, loot_modifier: 0.9, discovery_modifier: 0.6, description: 'A dangerous storm.' },
    { name: 'blizzard', emoji: '❄️', travel_multiplier: 1.0, blocks_travel: 1 as const, combat_modifier: 1.3, loot_modifier: 0.8, discovery_modifier: 0.4, description: 'Whiteout — no travel.' },
  ];
  for (const c of conditions) upsertCondition(db, c);
  upsertBiome(db, 'temperate', 'Mild and variable.');
  setBiomeCondition(db, 'temperate', 'clear', 5);
  setBiomeCondition(db, 'temperate', 'rain', 3);
  setBiomeCondition(db, 'temperate', 'storm', 1);
  setTransition(db, 'temperate', 'clear', 'clear', 4);
  setTransition(db, 'temperate', 'clear', 'rain', 2);
  setTransition(db, 'temperate', 'rain', 'storm', 2);
  setTransition(db, 'temperate', 'rain', 'clear', 2);
  setTransition(db, 'temperate', 'storm', 'rain', 3);
  upsertBiome(db, 'arctic', 'Frozen and harsh.');
  setBiomeCondition(db, 'arctic', 'clear', 3);
  setBiomeCondition(db, 'arctic', 'blizzard', 2);
  setTransition(db, 'arctic', 'clear', 'blizzard', 2);
  setTransition(db, 'arctic', 'blizzard', 'clear', 1);
}

const gm: Command = {
  data: new SlashCommandBuilder()
    .setName('gm')
    .setDescription('Game-master tools')
    .addSubcommandGroup((g) =>
      g
        .setName('world')
        .setDescription('Planets & locations')
        .addSubcommand((s) =>
          s.setName('add-planet').setDescription('Make a Discord category a planet')
            .addChannelOption((o) => o.setName('planet').setDescription('The category that is this planet').setRequired(true).addChannelTypes(ChannelType.GuildCategory)))
        .addSubcommand((s) =>
          s.setName('remove-planet').setDescription('Unregister a planet')
            .addChannelOption((o) => o.setName('planet').setDescription('The category to unregister').setRequired(true).addChannelTypes(ChannelType.GuildCategory)))
        .addSubcommand((s) =>
          s.setName('list').setDescription('List planets and registered locations')),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('config')
        .setDescription('Core settings')
        .addSubcommand((s) =>
          s.setName('spawn').setDescription('Set the spawn location')
            .addChannelOption((o) => o.setName('location').setDescription('Spawn channel').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('error-channel').setDescription('Set the error report channel')
            .addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('gm-role').setDescription('Set the GM role (in addition to admins)')
            .addRoleOption((o) => o.setName('role').setDescription('GM role').setRequired(true)))
        .addSubcommand((s) => s.setName('respawn').setDescription('Set the death respawn location')
          .addChannelOption((o) => o.setName('location').setDescription('Respawn location').setRequired(true)))
        .addSubcommand((s) => s.setName('wanted-role').setDescription('Set the wanted role')
          .addRoleOption((o) => o.setName('role').setDescription('Wanted role').setRequired(true)))
        .addSubcommand((s) => s.setName('wanted-duration').setDescription('Set wanted duration (ms)')
          .addIntegerOption((o) => o.setName('ms').setDescription('Duration in ms').setRequired(true).setMinValue(1)))
        .addSubcommand((s) => s.setName('wanted-fine').setDescription('Set the base fine (credits)')
          .addIntegerOption((o) => o.setName('credits').setDescription('Fine in credits').setRequired(true).setMinValue(0)))
        .addSubcommand((s) => s.setName('restitution-pct').setDescription('Percent of a fine paid to the victim')
          .addIntegerOption((o) => o.setName('pct').setDescription('0-100').setRequired(true).setMinValue(0).setMaxValue(100)))
        .addSubcommand((s) => s.setName('orientation-channel').setDescription('Set the channel with the Begin Orientation button, and post it')
          .addChannelOption((o) => o.setName('channel').setDescription('Orientation channel').setRequired(true).addChannelTypes(ChannelType.GuildText)))
        .addSubcommand((s) => s.setName('ai-name').setDescription("Set the bot's in-story AI name")
          .addStringOption((o) => o.setName('name').setDescription('AI name').setRequired(true)))
        .addSubcommand((s) => s.setName('bot-name').setDescription("Set the bot's display name; the narrator keeps its own")
          .addStringOption((o) => o.setName('name').setDescription("The bot's name here; leave out for the narrator's").setMaxLength(32)))
        .addSubcommand((s) => s.setName('mud-ai-name').setDescription('Set the reserved MUD voice name')
          .addStringOption((o) => o.setName('name').setDescription('MUD AI name').setRequired(true)))
        .addSubcommand((s) => s.setName('mod-feed-channel').setDescription('Set the private mod-feed channel')
          .addChannelOption((o) => o.setName('channel').setDescription('Mod-feed channel').setRequired(true)))
        .addSubcommand((s) => s.setName('narration').setDescription('AI narration: turn on/off, set the daily cap, or show status')
          .addBooleanOption((o) => o.setName('enabled').setDescription('Narrate arrivals, departures, weather and hunt results'))
          .addIntegerOption((o) => o.setName('daily-cap').setDescription('Max AI calls per day for this server').setMinValue(0))
          .addIntegerOption((o) => o.setName('player-hourly').setDescription("Max narrated lines per hour from one player's actions").setMinValue(0))
          .addIntegerOption((o) => o.setName('scene-lines').setDescription('Recent lines from a place the narrator sees, with its story notes (0 = none)').setMinValue(0).setMaxValue(SCENE_LINES_MAX)))
        .addSubcommand((s) => s.setName('character-posts').setDescription("Repost messages as characters: on/off, or show status")
          .addBooleanOption((o) => o.setName('enabled').setDescription('Players post as their characters (on by default; each can turn it off)'))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('traits')
        .setDescription('Character trait option lists')
        .addSubcommand((s) => s.setName('set').setDescription('Set a trait option list (comma-separated)')
          .addStringOption((o) => o.setName('field').setDescription('pronouns | origin | demeanor').setRequired(true)
            .addChoices({ name: 'pronouns', value: 'pronouns' }, { name: 'origin', value: 'origin' }, { name: 'demeanor', value: 'demeanor' }))
          .addStringOption((o) => o.setName('options').setDescription('Comma-separated options').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('Show current trait option lists')),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('link')
        .setDescription('Travel edges between locations')
        .addSubcommand((s) =>
          s.setName('add').setDescription('Create/update a travel edge')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true))
            .addBooleanOption((o) => o.setName('vehicle').setDescription('Allow vehicles on this edge (default no)'))
            .addIntegerOption((o) => o.setName('walk').setDescription('Walk seconds (default: world default)'))
            .addIntegerOption((o) => o.setName('vehicle-seconds').setDescription('Vehicle seconds (default: world default)'))
            .addIntegerOption((o) => o.setName('fare').setDescription('Vehicle fare in credits (default: world default)')))
        .addSubcommand((s) =>
          s.setName('remove').setDescription('Delete a travel edge')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List all travel edges')),
    )
    .addSubcommandGroup((g) => g.setName('economy').setDescription('Economy & gambling tuning')
      .addSubcommand((s) => s.setName('gambling-add').setDescription('Mark a location as a gambling spot')
        .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true)))
      .addSubcommand((s) => s.setName('gambling-remove').setDescription('Unmark a gambling location')
        .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true)))
      .addSubcommand((s) => s.setName('gambling-list').setDescription('List gambling locations'))
      .addSubcommand((s) => s.setName('house-edge').setDescription('Set the gambling house edge (0-1)')
        .addNumberOption((o) => o.setName('edge').setDescription('e.g. 0.05').setRequired(true).setMinValue(0).setMaxValue(1)))
      .addSubcommand((s) => s.setName('drip').setDescription('Set the engagement drip (amount/cap/window seconds)')
        .addIntegerOption((o) => o.setName('amount').setDescription('Per-action credits').setMinValue(0))
        .addIntegerOption((o) => o.setName('cap').setDescription('Max per window').setMinValue(0))
        .addIntegerOption((o) => o.setName('window').setDescription('Window seconds').setMinValue(1))))
    .addSubcommandGroup((g) =>
      g
        .setName('species')
        .setDescription('Species list')
        .addSubcommand((s) =>
          s.setName('add').setDescription('Add a species')
            .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('remove').setDescription('Remove a species')
            .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('travel')
        .setDescription('Travel tuning')
        .addSubcommand((s) =>
          s.setName('seconds').setDescription('Set the time between planets (same planet: instant)')
            .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true).setMinValue(0))),
    )
    .addSubcommandGroup((g) =>
      g.setName('condition').setDescription('Weather condition catalog')
        .addSubcommand((s) => s.setName('add').setDescription('Add/update a condition')
          // At most 100 characters each (review, 2026-12-30): longer, the weather post could go over Discord's limits and not post.
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true).setMaxLength(100))
          .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setMaxLength(100))
          .addNumberOption((o) => o.setName('travel-multiplier').setDescription('Travel time multiplier (default 1)'))
          .addBooleanOption((o) => o.setName('blocks-travel').setDescription('Blocks travel?'))
          .addNumberOption((o) => o.setName('combat-modifier').setDescription('Combat modifier (stored)'))
          .addNumberOption((o) => o.setName('loot-modifier').setDescription('Loot modifier (stored)'))
          .addNumberOption((o) => o.setName('discovery-modifier').setDescription('Discovery/map modifier (stored)'))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a condition')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('biome').setDescription('Biome catalog')
        .addSubcommand((s) => s.setName('add').setDescription('Add/update a biome')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a biome')
          .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true)))
        .addSubcommand((s) => s.setName('condition').setDescription('Set a biome condition weight')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('condition').setDescription('Condition').setRequired(true))
          .addIntegerOption((o) => o.setName('weight').setDescription('Base weight').setRequired(true)))
        .addSubcommand((s) => s.setName('transition').setDescription('Set a transition weight')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('from').setDescription('From condition').setRequired(true))
          .addStringOption((o) => o.setName('to').setDescription('To condition').setRequired(true))
          .addIntegerOption((o) => o.setName('weight').setDescription('Weight').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('weather').setDescription('Weather control')
        .addSubcommand((s) => s.setName('terraform').setDescription("Change a location's biome")
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('terraform-planet').setDescription("Change a planet's locations' biome")
          .addStringOption((o) => o.setName('planet').setDescription('Planet').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('set').setDescription('Force a location condition now')
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('condition').setDescription('Condition').setRequired(true)))
        .addSubcommand((s) => s.setName('climate').setDescription('Set a planet default biome')
          .addStringOption((o) => o.setName('planet').setDescription('Planet').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true)))
        .addSubcommand((s) => s.setName('seed-defaults').setDescription('Seed a starter weather catalog'))
        .addSubcommand((s) => s.setName('interval').setDescription('Set weather tick seconds (applies on restart)')
          .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true)))
        .addSubcommand((s) => s.setName('announce-ttl').setDescription('Seconds before a weather announcement is deleted')
          .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('map').setDescription('Map settings')
        .addSubcommand((s) => s.setName('detail-threshold').setDescription('Set the weather detail threshold (0..1)')
          .addNumberOption((o) => o.setName('value').setDescription('0..1').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('starport').setDescription('Starports (shuttles between them all)')
        .addSubcommand((s) => s.setName('add').setDescription('Make a location a starport (shuttles to all other starports)')
          .addChannelOption((o) => o.setName('location').setDescription('The starport location').setRequired(true))
          .addChannelOption((o) => o.setName('vehicle').setDescription('Shuttle (in-flight) channel').setRequired(true))
          .addIntegerOption((o) => o.setName('duration').setDescription('Flight seconds (default 60)'))
          .addIntegerOption((o) => o.setName('interval').setDescription('Seconds between departures (default 300)'))
          .addIntegerOption((o) => o.setName('boarding-window').setDescription('Boarding window seconds (default 60)')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a starport')
          .addChannelOption((o) => o.setName('location').setDescription('The starport location').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List starports'))
        .addSubcommand((s) => s.setName('cost').setDescription("Set a starport's charter fuel cost")
          .addChannelOption((o) => o.setName('location').setDescription('The starport location').setRequired(true))
          .addIntegerOption((o) => o.setName('fuel').setDescription('Base fuel cost').setRequired(true)))
        .addSubcommand((s) => s.setName('depart').setDescription('Open boarding now (testing)')
          .addChannelOption((o) => o.setName('location').setDescription('The starport location').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('prison').setDescription('Prison configuration')
        .addSubcommand((s) => s.setName('planet').setDescription('Set the prison planet')
          .addStringOption((o) => o.setName('planet').setDescription('Planet name').setRequired(true)))
        .addSubcommand((s) => s.setName('cell-add').setDescription('Add a prison spawn cell')
          .addChannelOption((o) => o.setName('location').setDescription('Cell location').setRequired(true)))
        .addSubcommand((s) => s.setName('cell-remove').setDescription('Remove a prison spawn cell')
          .addChannelOption((o) => o.setName('location').setDescription('Cell location').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('Show the prison planet and cells')))
    .addSubcommandGroup((g) =>
      g.setName('item').setDescription('Item catalog & grants')
        .addSubcommand((s) => s.setName('define').setDescription('Define/update an item type')
          .addStringOption((o) => o.setName('id').setDescription('Item id').setRequired(true))
          .addStringOption((o) => o.setName('name').setDescription('Display name').setRequired(true))
          .addStringOption((o) => o.setName('rarity').setDescription('Rarity'))
          .addIntegerOption((o) => o.setName('value').setDescription('Nominal value'))
          .addStringOption((o) => o.setName('kind').setDescription('Kind/tag (material, fuel, gear, key, ...)'))
          .addBooleanOption((o) => o.setName('unique').setDescription('Unique instanced item?'))
          .addNumberOption((o) => o.setName('weight').setDescription('kg (1 if new)').setMinValue(0).setMaxValue(100_000))
          .addStringOption((o) => o.setName('description').setDescription('Description')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove an item type')
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List item types'))
        .addSubcommand((s) => s.setName('give').setDescription('Give items to a player')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity (default 1)')))
        .addSubcommand((s) => s.setName('take').setDescription('Take items from a player')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity (default 1)')))
        .addSubcommand((s) => s.setName('carry-limit').setDescription('What a character can carry')
          .addNumberOption((o) => o.setName('base').setDescription('kg').setMinValue(0).setMaxValue(100_000))
          .addNumberOption((o) => o.setName('per-energy').setDescription('kg per point of Energy').setMinValue(0).setMaxValue(100_000)))
        .addSubcommand((s) => s.setName('consumable').setDescription("Set an item's food/drink mood effect")
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('happiness').setDescription('Δ happiness'))
          .addIntegerOption((o) => o.setName('energy').setDescription('Δ energy'))
          .addIntegerOption((o) => o.setName('comfort').setDescription('Δ comfort'))
          .addIntegerOption((o) => o.setName('sociability').setDescription('Δ sociability'))))
    .addSubcommandGroup((g) =>
      g.setName('resource').setDescription('Biome resource templates')
        .addSubcommand((s) => s.setName('set').setDescription('Define/update a biome resource')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addStringOption((o) => o.setName('method').setDescription('mine or gather').setRequired(true)
            .addChoices({ name: 'mine', value: 'mine' }, { name: 'gather', value: 'gather' }))
          .addNumberOption((o) => o.setName('max').setDescription('Pool capacity').setRequired(true))
          .addNumberOption((o) => o.setName('regen').setDescription('Regen per minute (idle)').setRequired(true))
          .addNumberOption((o) => o.setName('extraction').setDescription('Extraction per minute (mined)').setRequired(true))
          .addIntegerOption((o) => o.setName('duration').setDescription('Session seconds').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a biome resource')
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List biome resources')
          .addStringOption((o) => o.setName('biome').setDescription('Filter by biome'))))
    .addSubcommandGroup((g) =>
      g.setName('node').setDescription('Resource node pools')
        .addSubcommand((s) => s.setName('set').setDescription('Override a location pool')
          .addChannelOption((o) => o.setName('location').setDescription('Location channel').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addNumberOption((o) => o.setName('amount').setDescription('Current amount').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('recipe').setDescription('Crafting recipes')
        .addSubcommand((s) => s.setName('set').setDescription('Create/update a recipe')
          .addStringOption((o) => o.setName('id').setDescription('Recipe id').setRequired(true))
          .addStringOption((o) => o.setName('name').setDescription('Display name').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Required biome (omit for anywhere)')))
        .addSubcommand((s) => s.setName('add-input').setDescription('Add/update an input line')
          .addStringOption((o) => o.setName('recipe').setDescription('Recipe id').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity').setRequired(true)))
        .addSubcommand((s) => s.setName('add-output').setDescription('Add/update an output line')
          .addStringOption((o) => o.setName('recipe').setDescription('Recipe id').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Delete a recipe')
          .addStringOption((o) => o.setName('recipe').setDescription('Recipe id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List recipes')))
    .addSubcommandGroup((g) =>
      g.setName('steal').setDescription('Theft tuning')
        .addSubcommand((s) => s.setName('chance').setDescription('Set base steal success chance (0..1)')
          .addNumberOption((o) => o.setName('value').setDescription('0.0 - 1.0').setRequired(true)))
        .addSubcommand((s) => s.setName('cooldown').setDescription('Set per-thief cooldown seconds')
          .addIntegerOption((o) => o.setName('seconds').setDescription('Cooldown seconds').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('shop').setDescription('Shops & prices')
        .addSubcommand((s) => s.setName('set').setDescription('Create/update a shop item')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id (fungible)').setRequired(true))
          .addNumberOption((o) => o.setName('max').setDescription('Max stock').setRequired(true))
          .addNumberOption((o) => o.setName('restock').setDescription('Restock per minute').setRequired(true))
          .addIntegerOption((o) => o.setName('buy').setDescription('Buy price (omit=derive, 0=disable)'))
          .addIntegerOption((o) => o.setName('sell').setDescription('Sell price (omit=derive, 0=disable)')))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove a shop item')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List shop items')
          .addChannelOption((o) => o.setName('location').setDescription('Shop location').setRequired(true)))
        .addSubcommand((s) => s.setName('markup').setDescription('Set global buy markup')
          .addNumberOption((o) => o.setName('value').setDescription('Multiplier on value').setRequired(true)))
        .addSubcommand((s) => s.setName('payout').setDescription('Set global sell payout')
          .addNumberOption((o) => o.setName('value').setDescription('Multiplier on value').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('ship').setDescription('Starship types')
        .addSubcommand((s) => s.setName('spec').setDescription('Define a ship type\'s stats')
          .addStringOption((o) => o.setName('item').setDescription('Item id (kind=ship)').setRequired(true))
          .addNumberOption((o) => o.setName('fuel-mult').setDescription('Fuel multiplier').setRequired(true))
          .addNumberOption((o) => o.setName('speed-mult').setDescription('Speed multiplier').setRequired(true))
          .addNumberOption((o) => o.setName('hold').setDescription('kg it takes (10,000 if new)').setMinValue(0).setMaxValue(1_000_000_000)))
        .addSubcommand((s) => s.setName('list').setDescription('List ship types')))
    .addSubcommandGroup((g) =>
      g.setName('charter').setDescription('Charter fuel')
        .addSubcommand((s) => s.setName('fuel-item').setDescription('Set the fuel item')
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('encounter').setDescription('Monsters & ruins')
        .addSubcommand((s) => s.setName('set').setDescription('Create/update an encounter')
          .addStringOption((o) => o.setName('id').setDescription('Encounter id').setRequired(true))
          .addStringOption((o) => o.setName('biome').setDescription('Biome').setRequired(true))
          .addStringOption((o) => o.setName('name').setDescription('Display name').setRequired(true))
          .addStringOption((o) => o.setName('kind').setDescription('monster or ruin').setRequired(true)
            .addChoices({ name: 'monster', value: 'monster' }, { name: 'ruin', value: 'ruin' }))
          .addNumberOption((o) => o.setName('success').setDescription('Win chance 0..1').setRequired(true))
          .addNumberOption((o) => o.setName('death').setDescription('Death chance on loss 0..1').setRequired(true))
          .addNumberOption((o) => o.setName('max').setDescription('Max spawns').setRequired(true))
          .addNumberOption((o) => o.setName('regen').setDescription('Spawns per minute').setRequired(true)))
        .addSubcommand((s) => s.setName('loot').setDescription('Add/update a loot line')
          .addStringOption((o) => o.setName('encounter').setDescription('Encounter id').setRequired(true))
          .addStringOption((o) => o.setName('item').setDescription('Item id').setRequired(true))
          .addNumberOption((o) => o.setName('chance').setDescription('Drop chance 0..1').setRequired(true))
          .addIntegerOption((o) => o.setName('qty').setDescription('Quantity').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Delete an encounter')
          .addStringOption((o) => o.setName('id').setDescription('Encounter id').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('List encounters')
          .addStringOption((o) => o.setName('biome').setDescription('Filter by biome'))))
    .addSubcommandGroup((g) =>
      g.setName('spawn').setDescription('Encounter spawn pools')
        .addSubcommand((s) => s.setName('set').setDescription('Override a location spawn pool')
          .addChannelOption((o) => o.setName('location').setDescription('Location').setRequired(true))
          .addStringOption((o) => o.setName('encounter').setDescription('Encounter id').setRequired(true))
          .addNumberOption((o) => o.setName('count').setDescription('Spawn count').setRequired(true))))
    .addSubcommandGroup((g) =>
      g.setName('player').setDescription('Player & world admin')
        .addSubcommand((s) => s.setName('release').setDescription('Release a character from prison')
          .addUserOption((o) => o.setName('player').setDescription('Player to release').setRequired(true)))
        .addSubcommand((s) => s.setName('restore').setDescription('Restore a retired location')
          .addChannelOption((o) => o.setName('location').setDescription('Channel').setRequired(true)))
        .addSubcommand((s) => s.setName('move').setDescription('Force-move a player to a location')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addChannelOption((o) => o.setName('location').setDescription('Destination').setRequired(true)))
        .addSubcommand((s) => s.setName('backup').setDescription('Write a database backup file'))
        .addSubcommand((s) => s.setName('kill').setDescription('Kill a player (drops their inventory as a corpse)')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true)))
        .addSubcommand((s) => s.setName('grant').setDescription('Grant (or deduct) credits')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addIntegerOption((o) => o.setName('amount').setDescription('Credits (may be negative)').setRequired(true)))
        .addSubcommand((s) => s.setName('set-wanted').setDescription('Mark a player wanted')
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addStringOption((o) => o.setName('crime').setDescription('Crime label (default: gm)'))
          .addBooleanOption((o) => o.setName('finable').setDescription('Can it be paid off? (default: true)'))
          .addIntegerOption((o) => o.setName('fine').setDescription('Fine credits (default: config)')))
        .addSubcommand((s) => s.setName('clear-wanted').setDescription("Clear a player's wanted status")
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true)))
        .addSubcommand((s) => s.setName('clear-portrait').setDescription("Remove a player's portrait (shown on character posts)")
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true)))
        .addSubcommand((s) => s.setName('ai-block').setDescription("Stop (or allow) the AI narrating a player's actions")
          .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
          .addBooleanOption((o) => o.setName('blocked').setDescription('true = block, false = allow again').setRequired(true)))),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const member = interaction.member as GuildMember | null;
    if (!member || !isGm(member, db)) {
      await interaction.editReply({ content: 'GM only.' });
      return;
    }
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    let message = 'Done.';

    if (group === 'world') {
      if (sub === 'list') {
        const cats = getWorldCategoryIds(db);
        const catLines = cats.length
          ? cats.map((id) => `• ${interaction.guild?.channels.cache.get(id)?.name ?? `(unknown ${id})`}`).join('\n')
          : '• (none — add one with /gm world add-planet)';
        const locs = listActiveLocations(db);
        const locLines = locs.length
          ? locs.map((l) => `• ${l.place} (planet ${l.planet}) → <#${l.id}>`).join('\n')
          : '• (none — add a planet, then put channels in its category)';
        message = `**Planets (${cats.length}):**\n${catLines}\n\n**Registered locations (${locs.length}):**\n${locLines}`;
      } else if (sub === 'remove-planet') {
        removeWorldCategory(db, interaction.options.getChannel('planet', true).id);
        message = 'Planet unregistered (its locations stay until their channels are removed).';
      } else {
        // add-planet: mark the category, then register every text channel in it.
        // Fetch channels from Discord (not the cache) so this is reliable.
        const picked = interaction.options.getChannel('planet', true);
        addWorldCategory(db, picked.id);
        const gmRoleId = getGmRoleId(db);
        const all = interaction.guild ? await interaction.guild.channels.fetch() : null;
        const planetName = all?.get(picked.id)?.name ?? picked.name;
        const registered: string[] = [];
        let textChannels = 0;
        for (const ch of all?.values() ?? []) {
          if (!ch || ch.parentId !== picked.id || ch.type !== ChannelType.GuildText) continue;
          textChannels++;
          const res = syncChannelCreated(db, {
            id: ch.id, parentId: picked.id, name: ch.name, planetName, now: Date.now(),
          });
          if (res.registered) {
            await hideChannel(ch);
            if (gmRoleId) await grantRoleView(ch, gmRoleId);
            if (res.planet) {
              const climate = getPlanetClimate(db, res.planet);
              if (climate) setLocationBiome(db, ch.id, climate);
            }
            registered.push(ch.name);
          }
        }
        message = registered.length
          ? `Planet "${planetName}" registered with ${registered.length} location(s): ${registered.join(', ')}.`
          : `Planet "${planetName}" registered, but found ${textChannels} text channel(s) inside it to register${textChannels === 0 ? ' — create text channels in that category (and make sure the bot can see them)' : ''}.`;
      }
    } else if (group === 'config') {
      if (sub === 'spawn') setSpawnLocationId(db, interaction.options.getChannel('location', true).id);
      else if (sub === 'error-channel') setErrorChannelId(db, interaction.options.getChannel('channel', true).id);
      else if (sub === 'respawn') setRespawnLocationId(db, interaction.options.getChannel('location', true).id);
      else if (sub === 'gm-role') setGmRoleId(db, interaction.options.getRole('role', true).id);
      else if (sub === 'wanted-role') { setWantedRoleId(db, interaction.options.getRole('role', true).id); await interaction.editReply({ content: 'Wanted role set.' }); return; }
      else if (sub === 'wanted-duration') { setWantedDurationMs(db, interaction.options.getInteger('ms', true)); await interaction.editReply({ content: 'Wanted duration set.' }); return; }
      else if (sub === 'wanted-fine') { setWantedFine(db, interaction.options.getInteger('credits', true)); await interaction.editReply({ content: 'Wanted fine set.' }); return; }
      else if (sub === 'restitution-pct') { setWantedRestitutionPct(db, interaction.options.getInteger('pct', true)); await interaction.editReply({ content: 'Restitution percent set.' }); return; }
      else if (sub === 'orientation-channel') {
        const channelId = interaction.options.getChannel('channel', true).id;
        setOrientationChannelId(db, channelId);
        // Post the standing button (2026-12-16); running this again posts it afresh and deletes the old one.
        const problem = await postOrientationButton(interaction.client, db, channelId);
        await interaction.editReply({
          content: problem
            ? `Orientation channel set, but the Begin Orientation button wasn't posted: ${problem}. Fix that and run this again.`
            : `Orientation channel set, and the Begin Orientation button is posted in <#${channelId}>. New members are also welcomed there with one.`,
        });
        return;
      }
      else if (sub === 'ai-name') {
        setWorldAiName(db, interaction.options.getString('name', true));
        if (interaction.guild) await syncBotNickname(interaction.guild, db);
        await interaction.editReply({ content: 'AI name set.' });
        return;
      }
      else if (sub === 'bot-name') {
        const name = interaction.options.getString('name')?.trim() || null;
        setBotName(db, name);
        const worn = interaction.guild ? await syncBotNickname(interaction.guild, db) : false;
        const said = name
          ? `Saved: the bot's name here is **${name}**. In the story the narrator is still ${getWorldAiName(db)}.`
          : `Saved: the bot wears the narrator's name again, **${getWorldAiName(db)}**.`;
        // false is any refusal (most often a missing permission): the name is kept and tried again at every startup (review).
        await interaction.editReply({ content: worn ? said : `${said} Discord didn't change my nickname yet; check that I have **Change Nickname**. I'll try again whenever I start.` });
        return;
      }
      else if (sub === 'mud-ai-name') {
        setMudAiName(db, interaction.options.getString('name', true));
        await interaction.editReply({ content: 'MUD AI name set.' });
        return;
      }
      else if (sub === 'character-posts') {
        const enabled = interaction.options.getBoolean('enabled');
        if (enabled !== null) setCharacterPostsEnabled(db, enabled);
        const on = isCharacterPostsEnabled(db);
        const me = interaction.guild?.members.me;
        const canPost = !!me?.permissions.has([PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.ManageMessages]);
        const lines = [
          `Character posts are **${on ? 'on' : 'off'}** here. Players' messages in game locations (and rooms there) are reposted under their character's name and portrait; each player can turn this off with the button on their \`/character\` sheet. A message starting with \`\\\`, \`((\` or \`//\` stays as typed.`,
        ];
        if (on && !readsMessages(interaction.client)) lines.push("⚠️ The bot isn't reading messages, so nothing is reposted yet: whoever runs it must switch on the **Message Content** intent in the Developer Portal (and not set `CHARACTER_POSTS=false`), then restart it.");
        if (on && !canPost) lines.push('⚠️ The bot needs the **Manage Webhooks** and **Manage Messages** permissions in game channels; until then messages stay as typed.');
        await interaction.editReply({ content: lines.join('\n') });
        if (enabled !== null) await postModFeed(interaction.client, db, `🎭 Character posts turned **${enabled ? 'on' : 'off'}** by GM <@${interaction.user.id}>.`);
        return;
      }
      else if (sub === 'narration') {
        const enabled = interaction.options.getBoolean('enabled');
        const cap = interaction.options.getInteger('daily-cap');
        const perPlayer = interaction.options.getInteger('player-hourly');
        const sceneLines = interaction.options.getInteger('scene-lines');
        if (enabled !== null) setNarrationEnabled(db, enabled);
        if (cap !== null) setNarrationDailyCap(db, cap);
        if (perPlayer !== null) setNarrationPlayerHourly(db, perPlayer);
        if (sceneLines !== null) setSceneLineCount(db, sceneLines);
        const client = await narrationClientStatus();
        const usage = getNarrationUsage(db, Date.now());
        const blocked = getAiBlockedPlayers(db).length;
        const lines = [
          `AI narration is **${isNarrationEnabled(db) ? 'on' : 'off'}** · ${usage.count}/${getNarrationDailyCap(db)} calls used today (UTC).`,
          `Each player: up to ${getNarrationPlayerHourly(db)} narrated lines an hour and ` +
            `${playerDailyShare(getNarrationDailyCap(db))} a day` +
            (blocked ? ` · ${blocked} player${blocked === 1 ? '' : 's'} blocked from the AI.` : '.'),
          sceneLinesStatus(db),
        ];
        const spend = await aiSpendToday();
        if (spend) lines.push(`Bot-wide AI spend today: $${spend.usd.toFixed(4)} of ${formatUsd(spend.budget)} (all servers).`);
        if (isNarrationEnabled(db) && client === 'no-key') {
          lines.push('⚠️ No `OPENROUTER_API_KEY` is configured, so every line stays static until the bot is restarted with one.');
        } else if (isNarrationEnabled(db) && client === 'disabled') {
          lines.push('⚠️ OpenRouter rejected the API key, so every line stays static until the bot is restarted with a valid one.');
        } else if (isNarrationEnabled(db) && client === 'over-budget') {
          lines.push('⛔ The bot-wide daily AI budget is spent; lines are static until 00:00 UTC.');
        } else if (isNarrationEnabled(db) && client === 'paused') {
          lines.push('⏸️ Paused for a few minutes after repeated API failures; lines are static until it retries.');
        } else if (isNarrationEnabled(db) && client === 'no-safety') {
          lines.push('⚠️ No safety classifier is configured (`AI_SAFETY_MODELS`), so every line stays static: AI text is never posted unchecked.');
        }
        if (isNarrationEnabled(db) && isAiPaused(db, Date.now())) {
          lines.push('⏸️ AI is paused on this server after repeated safety flags; see `/ai status`.');
        }
        await interaction.editReply({ content: lines.join('\n') });
        return;
      }
      else if (sub === 'mod-feed-channel') {
        setModFeedChannelId(db, interaction.options.getChannel('channel', true).id);
        await interaction.editReply({ content: 'Mod-feed channel set.' });
        return;
      }
    } else if (group === 'traits') {
      if (sub === 'list') {
        const lines = (['pronouns', 'origin', 'demeanor'] as const).map((f) => `**${f}**: ${getTraitOptions(db, f).join(', ')}`);
        await interaction.editReply({ content: lines.join('\n') });
        return;
      }
      const field = interaction.options.getString('field', true) as 'pronouns' | 'origin' | 'demeanor';
      const options = interaction.options.getString('options', true).split(',').map((s) => s.trim()).filter(Boolean);
      setTraitOptions(db, field, options);
      await interaction.editReply({ content: `Set ${field} options.` });
      return;
    } else if (group === 'link') {
      if (sub === 'list') {
        const rows = listAllRoutes(db).filter((r) => r.state === 'open');
        const lines = rows.map((r) => {
          const an = getLocation(db, r.a_id)?.name ?? r.a_id;
          const bn = getLocation(db, r.b_id)?.name ?? r.b_id;
          return `• ${an} ↔ ${bn} — methods ${r.methods}` +
            (r.vehicle_fare != null ? ` (fare ${r.vehicle_fare})` : '');
        });
        await interaction.editReply({ content: lines.length ? lines.join('\n') : 'No travel edges yet.' });
        return;
      }
      const a = interaction.options.getChannel('a', true).id;
      const b = interaction.options.getChannel('b', true).id;
      if (sub === 'remove') {
        deleteEdge(db, a, b);
        await interaction.editReply({ content: 'Edge removed.' });
        return;
      }
      // sub === 'add'
      const vehicle = interaction.options.getBoolean('vehicle') ?? false;
      upsertEdge(db, a, b, {
        methods: vehicle ? 'walk,vehicle' : 'walk',
        walkSeconds: interaction.options.getInteger('walk'),
        vehicleSeconds: interaction.options.getInteger('vehicle-seconds'),
        vehicleFare: interaction.options.getInteger('fare'),
      });
      await interaction.editReply({ content: 'Edge saved.' });
      return;
    } else if (group === 'economy') {
      if (sub === 'gambling-list') {
        const ids = getGamblingLocationIds(db);
        const names = ids.map((id) => getLocation(db, id)?.name ?? id);
        await interaction.editReply({ content: names.length ? names.join('\n') : 'No gambling locations.' });
        return;
      }
      if (sub === 'gambling-add' || sub === 'gambling-remove') {
        const id = interaction.options.getChannel('location', true).id;
        if (sub === 'gambling-add') addGamblingLocation(db, id); else removeGamblingLocation(db, id);
        await interaction.editReply({ content: 'Done.' });
        return;
      }
      if (sub === 'house-edge') { setHouseEdge(db, interaction.options.getNumber('edge', true)); }
      else { // drip
        const a = interaction.options.getInteger('amount'); if (a !== null) setDripAmount(db, a);
        const c = interaction.options.getInteger('cap'); if (c !== null) setDripCapPerWindow(db, c);
        const w = interaction.options.getInteger('window'); if (w !== null) setDripWindowSeconds(db, w);
      }
      await interaction.editReply({ content: 'Economy updated.' });
      return;
    } else if (group === 'species') {
      const name = interaction.options.getString('name', true);
      if (sub === 'add') addSpecies(db, name);
      else removeSpecies(db, name);
    } else if (group === 'travel' && sub === 'seconds') {
      setTravelSeconds(db, interaction.options.getInteger('seconds', true));
    } else if (group === 'condition') {
      if (sub === 'add') {
        upsertCondition(db, {
          name: interaction.options.getString('name', true),
          emoji: interaction.options.getString('emoji') ?? '',
          travel_multiplier: interaction.options.getNumber('travel-multiplier') ?? 1.0,
          blocks_travel: interaction.options.getBoolean('blocks-travel') ? 1 : 0,
          combat_modifier: interaction.options.getNumber('combat-modifier') ?? 1.0,
          loot_modifier: interaction.options.getNumber('loot-modifier') ?? 1.0,
          discovery_modifier: interaction.options.getNumber('discovery-modifier') ?? 1.0,
          description: interaction.options.getString('description') ?? '',
        });
      } else {
        removeCondition(db, interaction.options.getString('name', true));
      }
    } else if (group === 'biome') {
      if (sub === 'add') upsertBiome(db, interaction.options.getString('name', true), interaction.options.getString('description') ?? '');
      else if (sub === 'remove') removeBiome(db, interaction.options.getString('name', true));
      else if (sub === 'condition') setBiomeCondition(db, interaction.options.getString('biome', true), interaction.options.getString('condition', true), interaction.options.getInteger('weight', true));
      else setTransition(db, interaction.options.getString('biome', true), interaction.options.getString('from', true), interaction.options.getString('to', true), interaction.options.getInteger('weight', true));
    } else if (group === 'weather') {
      const deps = buildWeatherDeps(interaction.client, db);
      if (sub === 'terraform') {
        const id = interaction.options.getChannel('location', true).id;
        const biome = interaction.options.getString('biome', true);
        setLocationBiome(db, id, biome);
        const cond = initialCondition(db, biome, Math.random);
        if (cond) {
          const prev = getLocationWeather(db, id)?.condition ?? null;
          setLocationWeather(db, id, cond, Date.now());
          await deps.onChange(id, prev, cond);
        }
        message = `Terraformed <#${id}> to biome **${biome}**.`;
      } else if (sub === 'terraform-planet') {
        const planet = interaction.options.getString('planet', true);
        const biome = interaction.options.getString('biome', true);
        let count = 0;
        for (const loc of listActiveLocationsByPlanet(db, planet)) {
          setLocationBiome(db, loc.id, biome);
          const cond = initialCondition(db, biome, Math.random);
          if (cond) {
            const prev = getLocationWeather(db, loc.id)?.condition ?? null;
            setLocationWeather(db, loc.id, cond, Date.now());
            await deps.onChange(loc.id, prev, cond);
          }
          count++;
        }
        message = `Terraformed ${count} location(s) on **${planet}** to **${biome}**.`;
      } else if (sub === 'set') {
        const id = interaction.options.getChannel('location', true).id;
        const condition = interaction.options.getString('condition', true);
        const prev = getLocationWeather(db, id)?.condition ?? null;
        setLocationWeather(db, id, condition, Date.now());
        await deps.onChange(id, prev, condition);
        message = `Weather at <#${id}> set to **${condition}**.`;
      } else if (sub === 'climate') {
        setPlanetClimate(db, interaction.options.getString('planet', true), interaction.options.getString('biome', true));
        message = 'Planet climate set.';
      } else if (sub === 'interval') {
        setConfig(db, 'weather_interval_seconds', String(interaction.options.getInteger('seconds', true)));
        if (interaction.guild) startGuildSchedules(interaction.guild);
        message = 'Weather interval updated.';
      } else if (sub === 'announce-ttl') {
        setConfig(db, 'weather_announcement_ttl_seconds', String(interaction.options.getInteger('seconds', true)));
        message = 'Weather announcement TTL updated.';
      } else {
        seedDefaultWeather(db);
        message = 'Seeded default weather catalog.';
      }
    } else if (group === 'prison') {
      if (sub === 'planet') {
        setPrisonPlanet(db, interaction.options.getString('planet', true));
        message = 'Prison planet set.';
      } else if (sub === 'cell-add') {
        addPrisonCell(db, interaction.options.getChannel('location', true).id);
        message = 'Prison cell added.';
      } else if (sub === 'cell-remove') {
        removePrisonCell(db, interaction.options.getChannel('location', true).id);
        message = 'Prison cell removed.';
      } else {
        const planet = getPrisonPlanet(db) ?? '(none)';
        const cells = getPrisonCells(db).map((id) => getLocation(db, id)?.name ?? id);
        message = `Prison planet: ${planet}\nCells: ${cells.length ? cells.join(', ') : '(none)'}`;
      }
    } else if (group === 'player') {
      if (sub === 'release') {
        releasePlayer(db, interaction.options.getUser('player', true).id);
        message = 'Character released.';
      } else if (sub === 'restore') {
        restoreLocation(db, interaction.options.getChannel('location', true).id);
      } else if (sub === 'move') {
        const target = interaction.options.getUser('player', true);
        const destId = interaction.options.getChannel('location', true).id;
        const player = getPlayer(db, target.id);
        if (!player || player.state !== 'active') {
          message = 'That user has no active character.';
        } else {
          const deps = buildMovementDeps(interaction.client, db);
          const oldLocation = player.current_location_id;
          cancelSession(db, target.id, Date.now());
          deps.cancel(target.id);
          db.transaction(() => {
            deleteTransit(db, target.id);
            setPlayerLocation(db, target.id, destId);
          })();
          if (oldLocation) await deps.revokeView(target.id, oldLocation);
          await deps.grantView(target.id, destId);
          try {
            recordDiscovery(db, target.id, destId, Date.now());
          } catch (error) {
            console.error('recordDiscovery (gm move) failed:', error);
          }
          try {
            const who = player.character_name;
            await deps.announce(destId, arrivalLine(who), { kind: 'arrival', keep: [who], plain: arrivalLine(who, plainName), summary: summarize.arrive(who) });
          } catch (error) {
            console.error('gm move announce failed:', error);
          }
          if (oldLocation) await deps.refreshPresence?.(oldLocation);
          await deps.refreshPresence?.(destId);
          message = `Moved ${player.character_name} to <#${destId}>.`;
        }
      } else if (sub === 'kill') {
        const target = interaction.options.getUser('player', true);
        const result = killPlayer(db, target.id, Date.now());
        if (!result.ok) {
          message = `Cannot kill: ${result.reason}`;
        } else {
          const deps = buildMovementDeps(interaction.client, db);
          if (result.fromLocationId) await deps.revokeView(target.id, result.fromLocationId);
          if (result.respawnLocationId) await deps.grantView(target.id, result.respawnLocationId);
          if (result.fromLocationId) await deps.refreshPresence?.(result.fromLocationId);
          if (result.respawnLocationId) await deps.refreshPresence?.(result.respawnLocationId);
          message = `${target} has died. Their corpse lies where they fell.`;
        }
      } else if (sub === 'grant') {
        addBalance(db, interaction.options.getUser('player', true).id, interaction.options.getInteger('amount', true));
        message = 'Credits updated.';
      } else if (sub === 'backup') {
        message = `Backup written: ${runBackup(db, 'data/backups', Date.now())}`;
      } else if (sub === 'set-wanted') {
        const p = interaction.options.getUser('player', true);
        const finable = (interaction.options.getBoolean('finable') ?? true) ? 1 : 0;
        const crime = interaction.options.getString('crime') ?? 'gm';
        markWanted(db, {
          userId: p.id,
          crime,
          finable,
          fine: interaction.options.getInteger('fine') ?? getWantedFine(db),
          victimId: null,
        }, Date.now());
        if (interaction.guild) await setMemberWantedRole(interaction.guild, db, p.id, true);
        await interaction.editReply({ content: `${p} is now wanted.` });
        await postModFeed(interaction.client, db,
          `🚨 Wanted set: ${feedWho(db, p.id)} for "${crime}" by GM <@${interaction.user.id}>.`);
        return;
      } else if (sub === 'clear-wanted') {
        const p = interaction.options.getUser('player', true);
        const wasWanted = isWanted(db, p.id, Date.now());
        clearWanted(db, p.id);
        if (interaction.guild) await setMemberWantedRole(interaction.guild, db, p.id, false);
        await interaction.editReply({ content: `${p} is no longer wanted.` });
        if (wasWanted) {
          await postModFeed(interaction.client, db,
            `✅ Wanted cleared: ${feedWho(db, p.id)} by GM <@${interaction.user.id}>.`);
        }
        return;
      } else if (sub === 'clear-portrait') {
        const p = interaction.options.getUser('player', true);
        if (!getPlayer(db, p.id)) {
          await interaction.editReply({ content: `${p} has no character here.`, allowedMentions: { parse: [] } });
          return;
        }
        setCharacterProfile(db, p.id, { portraitUrl: null });
        await interaction.editReply({ content: `${p}'s portrait is cleared; their character posts use their own avatar.`, allowedMentions: { parse: [] } });
        await postModFeed(interaction.client, db, `🖼️ Portrait cleared: ${feedWho(db, p.id)} by GM <@${interaction.user.id}>.`);
        return;
      } else if (sub === 'ai-block') {
        const p = interaction.options.getUser('player', true);
        const blocked = interaction.options.getBoolean('blocked', true);
        setAiBlocked(db, p.id, blocked);
        await interaction.editReply({
          content: blocked
            ? `${p}'s actions will no longer be sent to the AI; their lines post as plain text.`
            : `${p}'s actions can be narrated by the AI again.`,
          allowedMentions: { parse: [] },
        });
        await postModFeed(interaction.client, db,
          `${blocked ? '🔇 AI blocked' : '🔈 AI unblocked'}: ${feedWho(db, p.id)} by GM <@${interaction.user.id}>.`);
        return;
      }
    } else if (group === 'map') {
      const value = interaction.options.getNumber('value', true);
      if (value < 0 || value > 1) {
        message = 'Detail threshold must be between 0 and 1.';
      } else {
        setConfig(db, 'map_detail_threshold', String(value));
        message = `Map detail threshold set to ${value}.`;
      }
    } else if (group === 'starport') {
      if (sub === 'add') {
        const location = interaction.options.getChannel('location', true).id;
        const vehicle = interaction.options.getChannel('vehicle', true);
        // GM enters seconds; store durations in MILLISECONDS (schedule math is ms epochs).
        const duration = (interaction.options.getInteger('duration') ?? 60) * 1000;
        const interval = (interaction.options.getInteger('interval') ?? 300) * 1000;
        const window = (interaction.options.getInteger('boarding-window') ?? 60) * 1000;
        if (interval <= duration + window) {
          message = 'interval must be greater than duration + boarding-window.';
        } else {
          createRoute(db, {
            id: location, hub_location_id: location, dest_location_id: '',
            vehicle_channel_id: vehicle.id,
            flight_duration: duration, departure_interval: interval,
            boarding_window: window, next_departure_at: Date.now() + interval,
          });
          if (vehicle.type === ChannelType.GuildText) {
            await hideChannel(vehicle as GuildChannel);
            const gmRoleId = getGmRoleId(db);
            if (gmRoleId) await grantRoleView(vehicle as GuildChannel, gmRoleId);
          }
          message = `Starport registered at <#${location}> — shuttles now serve all other starports.`;
        }
      } else if (sub === 'remove') {
        const location = interaction.options.getChannel('location', true).id;
        deleteFlight(db, location);
        clearPassengers(db, location);
        clearBookings(db, location);
        removeRoute(db, location);
        await removeBoard(interaction.client, db, location);
        message = 'Starport removed.';
      } else if (sub === 'list') {
        const ports = listStarports(db);
        message = ports.length
          ? ports.map((p) => `<#${p.id}> — every ${p.departure_interval / 1000}s, ${p.flight_duration / 1000}s flight`).join('\n')
          : 'No starports. Add one with /gm starport add.';
      } else if (sub === 'cost') {
        setRouteCharterFuelCost(db, interaction.options.getChannel('location', true).id, interaction.options.getInteger('fuel', true));
        message = 'Charter fuel cost set.';
      } else {
        // depart: open boarding now (testing)
        const location = interaction.options.getChannel('location', true).id;
        if (!getRoute(db, location)) {
          message = 'No such starport.';
        } else {
          // Boarding opens now, with the full boarding window to book before it leaves.
          setNextDeparture(db, location, Date.now() + getRoute(db, location)!.boarding_window);
          if (!getFlight(db, location)) await tickTransit(buildTransitDeps(interaction.client, db));
          message = `Opened boarding for <#${location}>.`;
        }
      }
    } else if (group === 'item') {
      if (sub === 'define') {
        // What's left out stays as it was (2026-12-21): a ship stays a ship, and giving an item a weight leaves its price.
        const id = interaction.options.getString('id', true);
        const name = interaction.options.getString('name', true);
        const was = getItemDef(db, id);
        const weight = interaction.options.getNumber('weight');
        defineItem(db, {
          id,
          name,
          description: interaction.options.getString('description') ?? was?.description ?? '',
          rarity: interaction.options.getString('rarity') ?? was?.rarity ?? 'common',
          value: interaction.options.getInteger('value') ?? was?.value ?? 0,
          kind: interaction.options.getString('kind') ?? was?.kind ?? 'material',
          is_unique: (interaction.options.getBoolean('unique') ?? was?.is_unique === 1) ? 1 : 0,
          weight_g: weight === null ? undefined : toGrams(weight),
        });
        settleItemType(db, id); // no longer a ship: its cargo comes out
        const now = getItemDef(db, id)!;
        message = `Item defined: ${name}, ${now.kind === 'ship' ? 'a ship (weighs nothing)' : kg(now.weight_g)}.`;
      } else if (sub === 'remove') {
        const id = interaction.options.getString('item', true);
        removeItemDef(db, id);
        settleItemType(db, id);
        message = 'Item removed.';
      } else if (sub === 'list') {
        const defs = listItemDefs(db);
        message = defs.length
          ? defs.map((d) => `${d.id} — ${d.name} (${d.rarity}${d.is_unique ? ', unique' : ''}) · ${d.kind === 'ship' ? 'ship' : kg(d.weight_g)}`).join('\n')
          : 'No items defined.';
      } else if (sub === 'give') {
        // Whatever it weighs (2026-12-21); told if they're over, but not by how much: that's the player's to know.
        const to = { type: 'player', id: interaction.options.getUser('player', true).id } as const;
        const result = giveItem(db, to, interaction.options.getString('item', true), interaction.options.getInteger('qty') ?? 1, Date.now());
        const over = result.ok && weightOf(db, to) > carryLimit(db, to.id);
        message = result.ok ? `Item given.${over ? " They now carry more than they can, so they can't take anything more until they're under their limit." : ''}` : `Cannot give: ${result.reason}`;
      } else if (sub === 'carry-limit') {
        const base = interaction.options.getNumber('base') ?? undefined;
        const perEnergy = interaction.options.getNumber('per-energy') ?? undefined;
        setCarryLimitKg(db, { base, perEnergy });
        const set = getCarryLimitKg(db);
        message = `Characters can carry ${kg(set.base * 1000)}, plus ${kg(set.perEnergy * 1000)} per point of Energy (${kg((set.base + set.perEnergy * 50) * 1000)} at 50).`;
      } else if (sub === 'consumable') {
        const itemId = interaction.options.getString('item', true);
        setConsumableEffect(db, itemId, {
          d_happiness: interaction.options.getInteger('happiness') ?? 0,
          d_energy: interaction.options.getInteger('energy') ?? 0,
          d_comfort: interaction.options.getInteger('comfort') ?? 0,
          d_sociability: interaction.options.getInteger('sociability') ?? 0,
        });
        await interaction.editReply({ content: `Set consumable effect for ${itemId}.` });
        return;
      } else {
        const result = takeItem(db, { type: 'player', id: interaction.options.getUser('player', true).id },
          interaction.options.getString('item', true), interaction.options.getInteger('qty') ?? 1);
        message = result.ok ? 'Item taken.' : `Cannot take: ${result.reason}`;
      }
    } else if (group === 'resource') {
      if (sub === 'set') {
        const itemId = interaction.options.getString('item', true);
        if (!getItemDef(db, itemId)) {
          message = `No such item "${itemId}". Define it with /gm item define first.`;
        } else {
          setBiomeResource(db, {
            biome: interaction.options.getString('biome', true),
            item_id: itemId,
            method: interaction.options.getString('method', true),
            max_amount: interaction.options.getNumber('max', true),
            regen_rate: interaction.options.getNumber('regen', true),
            extraction_rate: interaction.options.getNumber('extraction', true),
            session_seconds: interaction.options.getInteger('duration', true),
          });
          message = 'Resource set.';
        }
      } else if (sub === 'remove') {
        removeBiomeResource(db, interaction.options.getString('biome', true), interaction.options.getString('item', true));
        message = 'Resource removed.';
      } else {
        const biome = interaction.options.getString('biome') ?? undefined;
        const rows = listBiomeResources(db, biome);
        message = rows.length
          ? rows.map((r) => `${r.biome}/${r.item_id} — ${r.method} (max ${r.max_amount}, regen ${r.regen_rate}/m, extract ${r.extraction_rate}/m, ${r.session_seconds}s)`).join('\n')
          : 'No resources defined.';
      }
    } else if (group === 'node') {
      upsertNode(db, interaction.options.getChannel('location', true).id, interaction.options.getString('item', true), interaction.options.getNumber('amount', true), Date.now());
      message = 'Node pool set.';
    } else if (group === 'steal') {
      if (sub === 'chance') {
        const value = interaction.options.getNumber('value', true);
        if (value < 0 || value > 1 || Number.isNaN(value)) {
          message = 'Chance must be between 0 and 1.';
        } else {
          setStealChance(db, value);
          message = `Steal chance set to ${value}.`;
        }
      } else {
        setStealCooldownSeconds(db, interaction.options.getInteger('seconds', true));
        message = 'Steal cooldown updated.';
      }
    } else if (group === 'recipe') {
      if (sub === 'set') {
        setRecipe(db, {
          id: interaction.options.getString('id', true),
          name: interaction.options.getString('name', true),
          required_biome: interaction.options.getString('biome') ?? null,
        });
        message = 'Recipe set.';
      } else if (sub === 'add-input' || sub === 'add-output') {
        const itemId = interaction.options.getString('item', true);
        const qty = interaction.options.getInteger('qty', true);
        if (!getItemDef(db, itemId)) {
          message = `No such item "${itemId}".`;
        } else if (qty <= 0) {
          message = 'Quantity must be positive.';
        } else {
          setRecipeItem(db, interaction.options.getString('recipe', true), sub === 'add-input' ? 'input' : 'output', itemId, qty);
          message = 'Recipe line set.';
        }
      } else if (sub === 'remove') {
        const recipeId = interaction.options.getString('recipe', true);
        db.transaction(() => {
          removeRecipe(db, recipeId);
          removeRecipeItems(db, recipeId);
        })();
        message = 'Recipe removed.';
      } else {
        const rows = listRecipes(db);
        message = rows.length
          ? rows.map((r) => `${r.id} — ${r.name}${r.required_biome ? ` @${r.required_biome}` : ''}`).join('\n')
          : 'No recipes defined.';
      }
    } else if (group === 'shop') {
      const loc = interaction.options.getChannel('location', true).id;
      if (sub === 'set') {
        const itemId = interaction.options.getString('item', true);
        const def = getItemDef(db, itemId);
        if (!def) {
          message = `No such item "${itemId}".`;
        } else if (def.is_unique === 1) {
          message = 'Shops can only deal in fungible (non-unique) items.';
        } else {
          const existing = getShopItem(db, loc, itemId);
          const max = interaction.options.getNumber('max', true);
          upsertShopItem(db, {
            location_id: loc, item_id: itemId,
            buy_price: interaction.options.getInteger('buy'),
            sell_price: interaction.options.getInteger('sell'),
            max_stock: max,
            restock_rate: interaction.options.getNumber('restock', true),
            stock: existing ? existing.stock : max,
            last_update_at: existing ? existing.last_update_at : Date.now(),
          });
          message = 'Shop item set.';
        }
      } else if (sub === 'remove') {
        removeShopItem(db, loc, interaction.options.getString('item', true));
        message = 'Shop item removed.';
      } else if (sub === 'list') {
        const rows = listShopItems(db, loc);
        message = rows.length
          ? rows.map((r) => `${r.item_id} — buy ${r.buy_price ?? 'auto'} / sell ${r.sell_price ?? 'auto'} · stock ${Math.floor(r.stock)}/${r.max_stock}`).join('\n')
          : 'No shop items here.';
      } else if (sub === 'markup') {
        setShopBuyMarkup(db, interaction.options.getNumber('value', true));
        message = 'Buy markup set.';
      } else {
        setShopSellPayout(db, interaction.options.getNumber('value', true));
        message = 'Sell payout set.';
      }
    } else if (group === 'ship') {
      if (sub === 'spec') {
        const itemId = interaction.options.getString('item', true);
        const def = getItemDef(db, itemId);
        if (!def) message = `No such item "${itemId}".`;
        else if (def.kind !== 'ship') message = 'That item is not kind=ship.';
        // Ships are flown and loaded one by one, each its own thing (2026-12-21).
        else if (def.is_unique !== 1) message = "That item isn't unique, so nobody could fly it or load it. Set unique: True with /gm item define first.";
        else {
          const hold = interaction.options.getNumber('hold');
          setShipSpec(db, { item_id: itemId, fuel_multiplier: interaction.options.getNumber('fuel-mult', true), speed_multiplier: interaction.options.getNumber('speed-mult', true), hold_g: hold === null ? undefined : toGrams(hold) });
          message = `Ship spec set: its hold takes ${kg(getShipSpec(db, itemId)!.hold_g)}.`;
        }
      } else {
        const rows = listShipSpecs(db);
        message = rows.length ? rows.map((r) => `${r.item_id} — fuel ×${r.fuel_multiplier}, speed ×${r.speed_multiplier}, hold ${kg(r.hold_g)}`).join('\n') : 'No ship types defined.';
      }
    } else if (group === 'charter') {
      // fuel-item only; per-starport cost lives under /gm starport cost.
      const itemId = interaction.options.getString('item', true);
      if (!getItemDef(db, itemId)) message = `No such item "${itemId}".`;
      else { setFuelItemId(db, itemId); message = 'Fuel item set.'; }
    } else if (group === 'encounter') {
      if (sub === 'set') {
        setBiomeEncounter(db, {
          id: interaction.options.getString('id', true),
          biome: interaction.options.getString('biome', true),
          name: interaction.options.getString('name', true),
          kind: interaction.options.getString('kind', true),
          success_chance: interaction.options.getNumber('success', true),
          death_chance: interaction.options.getNumber('death', true),
          max_spawns: interaction.options.getNumber('max', true),
          regen_rate: interaction.options.getNumber('regen', true),
        });
        message = 'Encounter set.';
      } else if (sub === 'loot') {
        const itemId = interaction.options.getString('item', true);
        if (!getItemDef(db, itemId)) message = `No such item "${itemId}".`;
        else {
          setEncounterLoot(db, interaction.options.getString('encounter', true), itemId, interaction.options.getNumber('chance', true), interaction.options.getInteger('qty', true));
          message = 'Loot line set.';
        }
      } else if (sub === 'remove') {
        const id = interaction.options.getString('id', true);
        db.transaction(() => { removeBiomeEncounter(db, id); removeEncounterLoot(db, id); })();
        message = 'Encounter removed.';
      } else {
        const rows = listBiomeEncounters(db, interaction.options.getString('biome') ?? undefined);
        message = rows.length
          ? rows.map((r) => `${r.id} — ${r.name} (${r.kind} @${r.biome}, win ${r.success_chance}, death ${r.death_chance})`).join('\n')
          : 'No encounters defined.';
      }
    } else if (group === 'spawn') {
      upsertSpawn(db, interaction.options.getChannel('location', true).id, interaction.options.getString('encounter', true), interaction.options.getNumber('count', true), Date.now());
      message = 'Spawn pool set.';
    }

    // A long list goes on in more messages, for the GM alone.
    const [first, ...rest] = splitForDiscord(message);
    await interaction.editReply({ content: first });
    for (const content of rest) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
  },
};

export default gm;
