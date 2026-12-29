import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getWorldAiName } from '../db/repositories/config.js';
import { NO_PINGS, sendNarration } from '../discord/aiIdentity.js';
import { lookEmbed } from '../discord/lookCard.js';
import { findTarget, lookAt, noticedYou, noticeLine, shouldPostNotice } from '../world/look.js';
import type { Command, Db } from '../types.js';
import { notInRoomReason } from '../world/roomPresence.js';

/** The command, with the database and clock passed in (tests pass their own). */
export async function runLook(interaction: ChatInputCommandInteraction, db: Db, now: number = Date.now()): Promise<void> {
  // Typed in a private room's thread they can't be in (2026-12-20): not a look at the main area instead.
  const outside = interaction.channelId ? notInRoomReason(db, interaction.user.id, interaction.channelId) : null;
  if (outside) {
    await interaction.editReply({ content: `${outside} Nothing was done.`, allowedMentions: NO_PINGS });
    return;
  }
  const target = findTarget(db, interaction.user.id, interaction.options.getString('who', true));
  if ('error' in target) {
    await interaction.editReply({ content: target.error, allowedMentions: NO_PINGS });
    return;
  }
  const targetId = target.id;
  const out = lookAt(db, interaction.user.id, targetId, now);
  if (!out.ok) {
    await interaction.editReply({ content: out.message, allowedMentions: NO_PINGS });
    return;
  }
  let content = '';
  if (out.noticed) {
    content = noticedYou(out.profile.name);
    // A public card in the place, at most once an hour for this pair.
    if (shouldPostNotice(db, interaction.user.id, targetId, now)) {
      // Where the looker is: their room's thread, if they're in one (2026-12-20).
      const channel = await interaction.client.channels.fetch(out.channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        // A card of its bold icon line, like a glance, never kept for story memory (2026-12-29).
        await sendNarration(channel, db, `**${noticeLine(out.profile.name, out.lookerName)}**`, { remember: false });
      }
    }
  }
  await interaction.editReply({ content, embeds: [lookEmbed(out, getWorldAiName(db))], allowedMentions: NO_PINGS });
}

const look: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('look')
    .setDescription('Look another character here over: their profile, and more the better you know them.')
    .addStringOption((o) => o.setName('who').setDescription('A character in your location').setRequired(true).setAutocomplete(true).setMaxLength(100)),
  async execute(interaction) {
    await runLook(interaction, getDb(interaction.guildId!));
  },
};

export default look;
