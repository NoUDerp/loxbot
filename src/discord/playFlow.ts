import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { playAction } from '../world/mood.js';
import { formatDeltas } from './moodFormat.js';

export async function runPlay(
  interaction: ChatInputCommandInteraction,
  activity: 'rest' | 'socialize' | 'game',
): Promise<void> {
  const db = getDb(interaction.guildId!);
  const r = playAction(db, interaction.user.id, activity, Date.now());
  if (!r.ok) {
    await interaction.editReply({ content: `${r.reason}${r.retryAfter ? ` (${r.retryAfter}s)` : ''}` });
    return;
  }
  const deltaStr = formatDeltas(r.applied ?? {});
  await interaction.editReply({ content: `You ${activity}. (${deltaStr})` });
}
