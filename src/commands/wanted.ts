// src/commands/wanted.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listWanted } from '../db/repositories/wanted.js';
import { getWantedStatus } from '../world/law.js';
import type { Command } from '../types.js';

function timeLeft(untilMs: number, now: number): string {
  const mins = Math.max(0, Math.round((untilMs - now) / 60000));
  return `${mins} min`;
}

const wanted: Command = {
  data: new SlashCommandBuilder()
    .setName('wanted')
    .setDescription('See who is wanted, or inspect one character.')
    .addUserOption((o) => o.setName('player').setDescription('Inspect a specific character')),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const now = Date.now();
    const target = interaction.options.getUser('player');
    if (target) {
      const w = getWantedStatus(db, target.id, now);
      const name = getPlayer(db, target.id)?.character_name ?? target.username;
      await interaction.reply({
        content: w
          ? `**${name}** is WANTED for ${w.crime}. Fine: ${w.fine}${w.finable ? '' : ' (unpayable)'}. Expires in ${timeLeft(w.wanted_until, now)}.`
          : `**${name}** is not wanted.`,
        ephemeral: true,
      });
      return;
    }
    const list = listWanted(db, now);
    const lines = list.map((w) => `• ${getPlayer(db, w.user_id)?.character_name ?? w.user_id} — ${w.crime} (${timeLeft(w.wanted_until, now)})`);
    await interaction.reply({ content: lines.length ? `**Wanted:**\n${lines.join('\n')}` : 'No one is currently wanted.', ephemeral: true });
  },
};
export default wanted;
