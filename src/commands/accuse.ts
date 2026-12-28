// src/commands/accuse.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { accuse } from '../world/law.js';
import { getPlayer } from '../db/repositories/players.js';
import { afterAccuse, discordLawSinks } from '../discord/lawEffects.js';
import { narrationPayload, rememberSceneLine } from '../discord/aiIdentity.js';
import { notInRoomReason } from '../world/roomPresence.js';
import type { Command } from '../types.js';

const accuseCmd: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('accuse')
    .setDescription('Accuse a character present with you of a crime.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you accuse?').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const target = interaction.options.getUser('player', true);
    // A room's thread the player can't be in (2026-12-20), as /look and /give.
    const outside = interaction.channelId ? notInRoomReason(db, interaction.user.id, interaction.channelId) : null;
    if (outside) {
      await interaction.editReply({ content: `${outside} Nothing was done.` });
      return;
    }
    const res = accuse(db, interaction.user.id, target.id, Date.now());
    if (!res.ok) {
      // Failures stay private (the deferred reply is ephemeral).
      await interaction.editReply({ content: `Cannot accuse: ${res.reason}` });
      return;
    }
    // Confirm privately, then announce publicly so everyone present sees it
    // (mirrors the old public-on-success behaviour).
    await interaction.editReply({ content: `You accuse ${target}. They are now WANTED.` });
    const where = getPlayer(db, interaction.user.id)?.current_location_id;
    await afterAccuse(db, discordLawSinks(interaction.client, interaction.guild, db), interaction.user.id, target.id, where,
      // A card, part of the scene as the /do accusation is (review minor, 2026-12-28).
      async (card) => rememberSceneLine(db, await interaction.followUp(narrationPayload(db, card.text, { summary: card.summary, ping: card.pings })), card.text));
  },
};
export default accuseCmd;
