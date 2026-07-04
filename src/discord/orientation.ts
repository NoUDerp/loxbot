import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  type GuildMember,
} from 'discord.js';
import { getOrientationChannelId } from '../db/repositories/config.js';
import { getDb } from '../db/connection.js';

export const BEGIN_BUTTON_ID = 'orientation:begin';

export async function greetNewMember(member: GuildMember): Promise<void> {
  const db = getDb(member.guild.id);
  const channelId = getOrientationChannelId(db);
  if (!channelId) return;
  const channel = await member.client.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const button = new ButtonBuilder().setCustomId(BEGIN_BUTTON_ID).setLabel('Begin Orientation').setStyle(ButtonStyle.Primary);
  await channel.send({
    content: `Welcome, <@${member.id}>. When you're ready, begin your orientation.`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  }).catch(() => {});
}
