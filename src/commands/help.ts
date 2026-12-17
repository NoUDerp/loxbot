import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { isCharacterPostsEnabled } from '../db/repositories/config.js';
import type { BotClient, Command } from '../types.js';

/** Discord's own Edit and Delete don't work on a character post (2026-12-17): what does. */
export const POST_HINT = 'Character posts: to edit or delete one, right-click or long-press it → **Apps**; `/edit` edits your latest; react ❌ to delete.';

const help: Command = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('List the commands loxbot knows.'),
  async execute(interaction) {
    const client = interaction.client as BotClient;
    const lines = client.commands
      .map((cmd) => `**/${cmd.data.name}** — ${cmd.data.description}`)
      .sort();
    const posts = isCharacterPostsEnabled(getDb(interaction.guildId!)) ? ['', POST_HINT] : [];
    // An embed, not the message text: the list passed Discord's 2,000 characters for text with /edit (2026-12-17); an embed holds 4,096.
    const embed = new EmbedBuilder().setTitle('Here is what I can do').setDescription([...lines, ...posts].join('\n'));
    await interaction.editReply({ embeds: [embed] });
  },
};

export default help;
