import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { resolveGamble } from '../world/gambling.js';

export async function runGamble(interaction: ChatInputCommandInteraction, game: 'coinflip' | 'dice'): Promise<void> {
  const db = getDb(interaction.guildId!);
  const bet = interaction.options.getInteger('bet', true);
  const r = resolveGamble(db, interaction.user.id, game, bet, Date.now(), Math.random);
  if (r.outcome === 'rejected') { await interaction.editReply({ content: r.reason }); return; }
  if (r.outcome === 'won') {
    await interaction.editReply({ content: `🎲 You bet ${bet} and **won ${r.profit}**! Balance: ${r.balance}.` });
    return;
  }
  await interaction.editReply({ content: `🎲 You bet ${bet} and lost. Balance: ${r.balance}.` });
}
