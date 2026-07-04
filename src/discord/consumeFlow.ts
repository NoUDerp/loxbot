import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { consumeForMood } from '../world/mood.js';
import { formatDeltas } from './moodFormat.js';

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
