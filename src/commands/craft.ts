import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { listRecipeItems } from '../db/repositories/recipeItems.js';
import { availableRecipes, craft, missingInputs } from '../world/crafting.js';
import type { Command } from '../types.js';

function summarise(db: ReturnType<typeof getDb>, recipeId: string): string {
  const lines = listRecipeItems(db, recipeId);
  const part = (role: string) => lines.filter((l) => l.role === role)
    .map((l) => `${l.qty}× ${getItemDef(db, l.item_id)?.name ?? l.item_id}`).join(' + ') || '—';
  return `${part('input')} → ${part('output')}`.slice(0, 100);
}

const craftCommand: Command = {
  data: new SlashCommandBuilder().setName('craft').setDescription('Craft an item from a recipe at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to craft.', ephemeral: true });
      return;
    }
    const recipes = availableRecipes(db, userId);
    if (recipes.length === 0) {
      await interaction.reply({ content: 'Nothing can be crafted here.', ephemeral: true });
      return;
    }
    const options = recipes.slice(0, 25).map((r) => {
      const affordable = missingInputs(db, userId, r.id).length === 0;
      return { label: `${r.name}${affordable ? '' : ' (missing items)'}`, description: summarise(db, r.id), value: r.id };
    });
    const select = new StringSelectMenuBuilder().setCustomId('craft:recipe').setPlaceholder('Craft what?').addOptions(options);
    await interaction.reply({ content: 'Choose a recipe:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = craft(db, userId, i.values[0], Date.now());
      await interaction.editReply({ content: result.ok ? 'You craft it.' : `Cannot craft: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Crafting cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default craftCommand;
