// src/commands/payfine.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { payFine } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import { feedWho, postModFeed } from '../discord/aiIdentity.js';
import type { Command } from '../types.js';

const payfine: Command = {
  data: new SlashCommandBuilder().setName('payfine').setDescription('Pay off your wanted status for a lower crime.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const res = payFine(db, interaction.user.id, Date.now());
    if (res.ok && interaction.guild) await setMemberWantedRole(interaction.guild, db, interaction.user.id, false);
    await interaction.editReply({
      content: res.ok
        ? `Fine paid. ${res.paidVictim ? `${res.paidVictim} in restitution, ` : ''}${res.paidSink} to the state. You are no longer wanted.`
        : `Cannot pay fine: ${res.reason}`,
    });
    if (res.ok) {
      await postModFeed(interaction.client, db,
        `💰 Fine paid: ${feedWho(db, interaction.user.id)} — ${res.paidVictim ?? 0} restitution, ${res.paidSink ?? 0} to the state.`);
    }
  },
};
export default payfine;
