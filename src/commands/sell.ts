import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import { sell, shopListing } from '../world/market.js';
import type { Command } from '../types.js';

const sellCommand: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('sell').setDescription('Sell an item to the shop at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a shop to sell.' });
      return;
    }
    const buying = new Map(shopListing(db, player.current_location_id, Date.now()).filter((e) => e.sellAvailable).map((e) => [e.itemId, e]));
    const held = holderContents(db, { type: 'player', id: userId }).stacks.filter((s) => buying.has(s.itemId));
    if (held.length === 0) {
      await interaction.editReply({ content: 'You have nothing this shop will buy.' });
      return;
    }
    const itemId = await askChoice(interaction, 'Sell what?', held.map((s) => ({
      label: `${s.name} (×${s.quantity})`,
      description: `+${buying.get(s.itemId)!.sellPrice}cr each`,
      value: s.itemId,
    })), { private: true });
    if (!itemId) {
      await interaction.editReply({ content: 'Sale cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const result = sell(db, userId, itemId, 1, Date.now());
    await interaction.editReply({ content: result.ok ? 'Sold.' : `Cannot sell: ${result.reason}`, components: [] });
  },
};

export default sellCommand;
