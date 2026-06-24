import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import { sell, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const sellCommand: Command = {
  data: new SlashCommandBuilder().setName('sell').setDescription('Sell an item to the shop at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a shop to sell.', ephemeral: true });
      return;
    }
    const buying = new Map(shopListing(db, player.current_location_id, Date.now()).filter((e) => e.sellAvailable).map((e) => [e.itemId, e]));
    const held = holderContents(db, { type: 'player', id: userId }).stacks.filter((s) => buying.has(s.itemId));
    if (held.length === 0) {
      await interaction.reply({ content: 'You have nothing this shop will buy.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('sell:item').setPlaceholder('Sell what?')
      .addOptions(held.slice(0, 25).map((s) => ({ label: `${s.name} (×${s.quantity})`, description: `+${buying.get(s.itemId)!.sellPrice}cr each`.slice(0, 100), value: s.itemId })));
    await interaction.reply({ content: 'Choose an item to sell:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = sell(db, userId, i.values[0], 1, Date.now());
      await interaction.editReply({ content: result.ok ? 'Sold.' : `Cannot sell: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Sale cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default sellCommand;
