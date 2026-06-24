import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import type { Command } from '../types.js';

const inventory: Command = {
  data: new SlashCommandBuilder().setName('inventory').setDescription('Show what you are carrying.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to /register a character first.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: interaction.user.id });
    if (stacks.length === 0 && instances.length === 0) {
      await interaction.reply({ content: 'Your pack is empty.', ephemeral: true });
      return;
    }
    const lines: string[] = ['🎒 **Inventory**'];
    for (const s of stacks) lines.push(`• ${s.name} ×${s.quantity} _(${s.rarity})_`);
    for (const i of instances) lines.push(`• ${i.name} _(${i.rarity}, unique)_`);
    await interaction.reply({ content: lines.join('\n'), ephemeral: true });
  },
};

export default inventory;
