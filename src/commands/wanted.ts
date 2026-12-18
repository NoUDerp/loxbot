// src/commands/wanted.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { wantedList, wantedOne } from '../world/playerInfo.js';
import type { Command } from '../types.js';

const wanted: Command = {
  data: new SlashCommandBuilder()
    .setName('wanted')
    .setDescription('See who is wanted, or inspect one character.')
    .addUserOption((o) => o.setName('player').setDescription('Inspect a specific character')),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const now = Date.now();
    const target = interaction.options.getUser('player');
    await interaction.editReply({ content: target ? wantedOne(db, target.id, target.username, now) : wantedList(db, now) });
  },
};
export default wanted;
