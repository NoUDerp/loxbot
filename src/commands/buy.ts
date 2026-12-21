import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { kg, unitWeight } from '../world/carry.js';
import { buy, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const buyCommand: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('buy').setDescription('Buy an item from the shop at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a shop to buy.' });
      return;
    }
    const buyable = shopListing(db, player.current_location_id, Date.now()).filter((e) => e.buyAvailable && e.stock >= 1);
    if (buyable.length === 0) {
      await interaction.editReply({ content: 'Nothing is for sale here.' });
      return;
    }
    const itemId = await askChoice(interaction, 'Buy what?', buyable.map((e) => ({
      label: `${e.name} — ${e.buyPrice}cr`,
      description: `In stock: ${Math.floor(e.stock)} · ${kg(unitWeight(db, e.itemId))} each`,
      value: e.itemId,
    })));
    if (!itemId) {
      await interaction.editReply({ content: 'Purchase cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const result = buy(db, userId, itemId, 1, Date.now());
    await interaction.editReply({ content: result.ok ? 'Purchased.' : `Cannot buy: ${result.reason}`, components: [] });
  },
};

export default buyCommand;
