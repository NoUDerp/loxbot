import { SlashCommandBuilder } from 'discord.js';
import { getAiClients } from '../ai/llmClient.js';
import { PLAYER_TEXT_MAX_CHARS } from '../ai/safety/guard.js';
import { getDb } from '../db/connection.js';
import { sendNarration, sendQuietLine } from '../discord/aiIdentity.js';
import { performDoOutcome } from '../discord/doFlow.js';
import { runDoWithRetry } from '../discord/doRetry.js';
import { editorAfterDo } from '../discord/profileEditor.js';
import { doHooks } from '../discord/lawEffects.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { askChoice, askYesNo } from '../discord/reactionPrompt.js';
import type { Command } from '../types.js';

/** `/do`'s shape under a name: `/me` (src/commands/me.ts, 2026-12-19) takes the same text. */
export function doCommandData(name: string, description: string) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .addStringOption((o) =>
      o.setName('text').setDescription('What your character does, e.g. "head over to the refinery"').setRequired(true).setMaxLength(PLAYER_TEXT_MAX_CHARS),
    );
}

const doCommand: Command = {
  data: doCommandData('do', 'Say what your character does, in your own words.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const text = interaction.options.getString('text', true);
    // Each attempt (the first, and any Try again after the wait) goes through the whole gate afresh.
    const attempt = async () => {
      const movement = buildMovementDeps(interaction.client, db);
      return performDoOutcome({
        db,
        userId: interaction.user.id,
        text,
        ai: await getAiClients(),
        movement,
        hooks: doHooks(interaction.client, interaction.guild, db, movement),
        ask: {
          choice: (question, labels) => askChoice(interaction, question, labels.map((label, value) => ({ label, value })), { private: true }),
          yesNo: (question) => askYesNo(interaction, question, { private: true }),
        },
        post: async (channelId, line, quiet) => {
          const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
          if (!channel || !('isSendable' in channel) || !channel.isSendable()) return false;
          return (quiet ? await sendQuietLine(channel, line) : await sendNarration(channel, db, line)) !== null;
        },
      });
    };
    const shown = await runDoWithRetry(interaction, text, attempt);
    // "Change my bio" (2026-12-18): the /profile editor, on the reply, after the /do's own lock is released.
    await editorAfterDo(interaction, db, shown);
  },
};

export default doCommand;
