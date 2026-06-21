import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  type GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import {
  addWorldCategory,
  getGmRoleId,
  removeWorldCategory,
  setErrorChannelId,
  setGmRoleId,
  setSpawnLocationId,
  setTravelDuration,
  type TravelMethod,
} from '../db/repositories/config.js';
import { restoreLocation } from '../db/repositories/locations.js';
import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setRouteDuration, setRouteState } from '../db/repositories/routes.js';
import { addSpecies, removeSpecies } from '../db/repositories/species.js';
import { deleteTransit } from '../db/repositories/transits.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import type { Command, Db } from '../types.js';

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

const gm: Command = {
  data: new SlashCommandBuilder()
    .setName('gm')
    .setDescription('Game-master tools')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommandGroup((g) =>
      g
        .setName('world')
        .setDescription('World categories')
        .addSubcommand((s) =>
          s.setName('add-category').setDescription('Mark a category as a planet')
            .addChannelOption((o) => o.setName('category').setDescription('Category').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('remove-category').setDescription('Unmark a category')
            .addChannelOption((o) => o.setName('category').setDescription('Category').setRequired(true))),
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
            .addRoleOption((o) => o.setName('role').setDescription('GM role').setRequired(true))),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('route')
        .setDescription('Route overrides')
        .addSubcommand((s) =>
          s.setName('cut').setDescription('Cut a connection')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('open').setDescription('Open a special connection')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true)))
        .addSubcommand((s) =>
          s.setName('duration').setDescription('Override travel seconds for a route')
            .addChannelOption((o) => o.setName('a').setDescription('Location A').setRequired(true))
            .addChannelOption((o) => o.setName('b').setDescription('Location B').setRequired(true))
            .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true))),
    )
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
          s.setName('set-duration').setDescription('Set base seconds for a method')
            .addStringOption((o) => o.setName('method').setDescription('Method').setRequired(true)
              .addChoices({ name: 'walk', value: 'walk' }, { name: 'bike', value: 'bike' }, { name: 'vehicle', value: 'vehicle' }))
            .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds').setRequired(true))),
    )
    .addSubcommand((s) =>
      s.setName('restore').setDescription('Restore a retired location')
        .addChannelOption((o) => o.setName('location').setDescription('Channel').setRequired(true)))
    .addSubcommand((s) =>
      s.setName('move').setDescription('Force-move a player to a location')
        .addUserOption((o) => o.setName('player').setDescription('Player').setRequired(true))
        .addChannelOption((o) => o.setName('location').setDescription('Destination').setRequired(true)))
    .addSubcommand((s) => s.setName('backup').setDescription('Write a database backup file')),
  async execute(interaction) {
    const db = getDb();
    const member = interaction.member as GuildMember | null;
    if (!member || !isGm(member, db)) {
      await interaction.reply({ content: 'GM only.', ephemeral: true });
      return;
    }
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    let message = 'Done.';

    if (group === 'world') {
      const cat = interaction.options.getChannel('category', true);
      if (sub === 'add-category') addWorldCategory(db, cat.id);
      else removeWorldCategory(db, cat.id);
    } else if (group === 'config') {
      if (sub === 'spawn') setSpawnLocationId(db, interaction.options.getChannel('location', true).id);
      else if (sub === 'error-channel') setErrorChannelId(db, interaction.options.getChannel('channel', true).id);
      else setGmRoleId(db, interaction.options.getRole('role', true).id);
    } else if (group === 'route') {
      const a = interaction.options.getChannel('a', true).id;
      const b = interaction.options.getChannel('b', true).id;
      if (sub === 'cut') setRouteState(db, a, b, 'cut');
      else if (sub === 'open') setRouteState(db, a, b, 'open');
      else setRouteDuration(db, a, b, interaction.options.getInteger('seconds', true));
    } else if (group === 'species') {
      const name = interaction.options.getString('name', true);
      if (sub === 'add') addSpecies(db, name);
      else removeSpecies(db, name);
    } else if (group === 'travel' && sub === 'set-duration') {
      setTravelDuration(db, interaction.options.getString('method', true) as TravelMethod, interaction.options.getInteger('seconds', true));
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
        deps.cancel(target.id);
        db.transaction(() => {
          deleteTransit(db, target.id);
          setPlayerLocation(db, target.id, destId);
        })();
        if (oldLocation) await deps.revokeView(target.id, oldLocation);
        await deps.grantView(target.id, destId);
        message = `Moved ${player.character_name} to <#${destId}>.`;
      }
    } else if (sub === 'backup') {
      message = `Backup written: ${runBackup(db, 'data/backups', Date.now())}`;
    }

    await interaction.reply({ content: message, ephemeral: true });
  },
};

export default gm;
