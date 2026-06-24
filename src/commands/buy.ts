import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { buy, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const buyCommand: Command = {
  data: new SlashCommandBuilder().setName('buy').setDescription('Buy an item from the shop at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a shop to buy.', ephemeral: true });
      return;
    }
    const buyable = shopListing(db, player.current_location_id, Date.now()).filter((e) => e.buyAvailable && e.stock >= 1);
    if (buyable.length === 0) {
      await interaction.reply({ content: 'Nothing is for sale here.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('buy:item').setPlaceholder('Buy what?')
      .addOptions(buyable.slice(0, 25).map((e) => ({ label: `${e.name} — ${e.buyPrice}cr`, description: `In stock: ${Math.floor(e.stock)}`.slice(0, 100), value: e.itemId })));
    await interaction.reply({ content: 'Choose an item to buy:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = buy(db, userId, i.values[0], 1, Date.now());
      await interaction.editReply({ content: result.ok ? 'Purchased.' : `Cannot buy: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Purchase cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default buyCommand;
