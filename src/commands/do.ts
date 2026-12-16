import { SlashCommandBuilder } from 'discord.js';
import { getAiClients } from '../ai/llmClient.js';
import { PLAYER_TEXT_MAX_CHARS } from '../ai/safety/guard.js';
import { getDb } from '../db/connection.js';
import { aiWrittenMessage } from '../discord/aiIdentity.js';
import { performDo } from '../discord/doFlow.js';
import { doHooks } from '../discord/lawEffects.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { askChoice, askYesNo } from '../discord/reactionPrompt.js';
import type { Command } from '../types.js';

const doCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('do')
    .setDescription('Say what your character does, in your own words.')
    .addStringOption((o) =>
      o.setName('text').setDescription('What your character does, e.g. "head over to the refinery"').setRequired(true).setMaxLength(PLAYER_TEXT_MAX_CHARS),
    ),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const movement = buildMovementDeps(interaction.client, db);
    const reply = await performDo({
      db,
      userId: interaction.user.id,
      text: interaction.options.getString('text', true),
      ai: await getAiClients(),
      movement,
      hooks: doHooks(interaction.client, interaction.guild, db, movement),
      ask: {
        choice: (question, labels) => askChoice(interaction, question, labels.map((label, value) => ({ label, value })), { private: true }),
        yesNo: (question) => askYesNo(interaction, question, { private: true }),
      },
      post: async (channelId, text) => {
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
        if (channel && 'isSendable' in channel && channel.isSendable()) await channel.send(aiWrittenMessage(db, text)).catch(() => {});
      },
    });
    await interaction.editReply({ content: reply, components: [] });
  },
};

export default doCommand;
