// src/commands/accuse.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { accuse } from '../world/law.js';
import { getPlayer } from '../db/repositories/players.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import { feedWhere, feedWho, postModFeed } from '../discord/aiIdentity.js';
import type { Command } from '../types.js';

const accuseCmd: Command = {
  data: new SlashCommandBuilder()
    .setName('accuse')
    .setDescription('Accuse a character present with you of a crime.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you accuse?').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const target = interaction.options.getUser('player', true);
    const res = accuse(db, interaction.user.id, target.id, Date.now());
    if (!res.ok) {
      // Failures stay private (the deferred reply is ephemeral).
      await interaction.editReply({ content: `Cannot accuse: ${res.reason}` });
      return;
    }
    if (interaction.guild) await setMemberWantedRole(interaction.guild, db, target.id, true);
    // Confirm privately, then announce publicly so everyone present sees it
    // (mirrors the old public-on-success behaviour).
    await interaction.editReply({ content: `You accuse ${target}. They are now WANTED.` });
    await interaction.followUp({ content: `${interaction.user} accuses ${target} — they are now WANTED.` });
    const where = getPlayer(db, interaction.user.id)?.current_location_id;
    await postModFeed(interaction.client, db,
      `📣 Report: ${feedWho(db, interaction.user.id)} accuses ${feedWho(db, target.id)}${feedWhere(where)} — now wanted.`);
  },
};
export default accuseCmd;
