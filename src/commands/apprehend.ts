// src/commands/apprehend.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { apprehend } from '../world/law.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { afterApprehend, discordLawSinks } from '../discord/lawEffects.js';
import { notInRoomReason } from '../world/roomPresence.js';
import type { Command } from '../types.js';

const apprehendCmd: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('apprehend')
    .setDescription('Take down a wanted character present with you.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you apprehend?').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const target = interaction.options.getUser('player', true);
    // A room's thread the player can't be in (2026-12-20), as /look and /give.
    const outside = interaction.channelId ? notInRoomReason(db, interaction.user.id, interaction.channelId) : null;
    if (outside) {
      await interaction.editReply({ content: `${outside} Nothing was done.` });
      return;
    }
    const res = apprehend(db, interaction.user.id, target.id, Date.now());
    if (!res.ok) {
      await interaction.editReply({ content: `Cannot apprehend: ${res.reason}` });
      return;
    }
    const deps = buildMovementDeps(interaction.client, db);
    const name = getPlayer(db, target.id)?.character_name ?? target.username;
    await afterApprehend(db, discordLawSinks(interaction.client, interaction.guild, db), deps, interaction.user.id, target.id,
      { fromLocationId: res.fromLocationId!, respawnLocationId: res.respawnLocationId! });
    await interaction.editReply({ content: `You apprehend ${name}. Justice is served.` });
  },
};
export default apprehendCmd;
