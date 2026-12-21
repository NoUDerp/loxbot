import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { availableRecipes, craft, missingInputs, recipeParts } from '../world/crafting.js';
import type { Command } from '../types.js';

function summarise(db: ReturnType<typeof getDb>, recipeId: string): string {
  const { inputs, outputs } = recipeParts(db, recipeId);
  return `${inputs} → ${outputs}`.slice(0, 100);
}

const craftCommand: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('craft').setDescription('Craft an item from a recipe at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to craft.' });
      return;
    }
    const recipes = availableRecipes(db, userId);
    if (recipes.length === 0) {
      await interaction.editReply({ content: 'Nothing can be crafted here.' });
      return;
    }
    const options = recipes.map((r) => {
      const affordable = missingInputs(db, userId, r.id).length === 0;
      return { label: `${r.name}${affordable ? '' : ' (missing items)'}`, description: summarise(db, r.id), value: r.id };
    });
    const recipeId = await askChoice(interaction, 'Craft what?', options, { private: true });
    if (!recipeId) {
      await interaction.editReply({ content: 'Crafting cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const result = craft(db, userId, recipeId, Date.now());
    await interaction.editReply({ content: result.ok ? 'You craft it.' : `Cannot craft: ${result.reason}`, components: [] });
  },
};

export default craftCommand;
