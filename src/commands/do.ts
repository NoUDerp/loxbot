import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { asksForGuide, type DoMode } from '../ai/do/guide.js';
import { getAiClients } from '../ai/llmClient.js';
import { PLAYER_TEXT_MAX_CHARS } from '../ai/safety/guard.js';
import { getDb } from '../db/connection.js';
import { sendNarration, sendQuietLine } from '../discord/aiIdentity.js';
import { performDoGuide, performDoOutcome } from '../discord/doFlow.js';
import { runDoWithRetry } from '../discord/doRetry.js';
import { editorAfterDo } from '../discord/profileEditor.js';
import { doHooks } from '../discord/lawEffects.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { askChoice, askYesNo } from '../discord/reactionPrompt.js';
import type { Command } from '../types.js';

/** `/rp` and `/roleplay` (2026-12-19): roleplay only. Every other name runs as `/do`. */
const RP_COMMANDS = new Set(['rp', 'roleplay']);
export const modeFor = (commandName: string): DoMode => (RP_COMMANDS.has(commandName) ? 'rp' : 'do');

/**
 * `/do`'s shape under a name: `/me` (src/commands/me.ts), `/rp` and `/roleplay`
 * (2026-12-19) take the same text. Optional since 2026-12-19: none gives the guide.
 */
export function doCommandData(name: string, description: string) {
  const example = modeFor(name) === 'rp' ? 'leans on the rail and hums' : 'head over to the refinery';
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .addStringOption((o) =>
      o.setName('text').setDescription(`What your character does, e.g. "${example}". Leave it empty for a guide.`).setRequired(false).setMaxLength(PLAYER_TEXT_MAX_CHARS),
    );
}

const doCommand: Command = {
  data: doCommandData('do', 'Say what your character does, in your own words.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const text = interaction.options.getString('text') ?? '';
    const mode = modeFor(interaction.commandName);
    // No text, only punctuation, or "help" (2026-12-19): the guide, privately. No AI, nothing posted, no wait used.
    if (asksForGuide(text)) {
      const guide = performDoGuide(db, interaction.user.id, mode, Date.now());
      await interaction.editReply({ content: guide.reply, allowedMentions: { parse: [] } });
      for (const part of guide.more ?? []) {
        await interaction.followUp({ content: part, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
      }
      return;
    }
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
        // The command's own name, fixed for every attempt: a Try again of /rp is still /rp.
        mode,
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
