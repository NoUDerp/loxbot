import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { playAction, PLAY_ACTIVITIES } from '../world/mood.js';
import type { Mood } from '../types.js';

const MOOD_EMOJI: Record<keyof Mood, string> = {
  happiness: '😊',
  energy: '⚡',
  comfort: '🛋',
  sociability: '💬',
};

function formatDeltas(applied: Partial<Mood>): string {
  return (Object.keys(MOOD_EMOJI) as (keyof Mood)[])
    .map((key) => {
      const value = applied[key];
      if (!value) return null;
      const sign = value > 0 ? '+' : '−';
      return `${MOOD_EMOJI[key]}${sign}${Math.abs(value)}`;
    })
    .filter((s): s is string => s !== null)
    .join(' ');
}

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
