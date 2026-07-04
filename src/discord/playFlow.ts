import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { playAction, PLAY_ACTIVITIES } from '../world/mood.js';
import { formatDeltas } from './moodFormat.js';

export async function runPlay(interaction: ChatInputCommandInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const activity = interaction.options.getString('activity', true) as keyof typeof PLAY_ACTIVITIES;
  const r = playAction(db, interaction.user.id, activity, Date.now());
  if (!r.ok) {
    await interaction.editReply({ content: `${r.reason}${r.retryAfter ? ` (${r.retryAfter}s)` : ''}` });
    return;
  }
  const deltaStr = formatDeltas(r.applied ?? {});
  await interaction.editReply({ content: `You ${activity}. (${deltaStr})` });
}
