import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { consumeForMood } from '../world/mood.js';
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

export async function runConsume(interaction: ChatInputCommandInteraction, verb: 'eat' | 'drink'): Promise<void> {
  const db = getDb(interaction.guildId!);
  const itemId = interaction.options.getString('item', true);
  const r = consumeForMood(db, interaction.user.id, itemId);
  if (!r.ok) {
    await interaction.editReply({ content: r.reason });
    return;
  }
  const name = getItemDef(db, itemId)?.name ?? itemId;
  const deltaStr = formatDeltas(r.applied ?? {});
  await interaction.editReply({ content: `You ${verb} the ${name}. (${deltaStr})` });
}
