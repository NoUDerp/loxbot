import { type Client, EmbedBuilder } from 'discord.js';
import { getErrorChannelId, getWorldAiName } from '../db/repositories/config.js';
import type { Db } from '../types.js';

export function formatErrorEmbed(context: string, error: unknown, aiName?: string): EmbedBuilder {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack ?? '' : '';
  const embed = new EmbedBuilder()
    .setTitle(`⚠️ Error: ${context}`.slice(0, 256))
    .setColor(0xff5555)
    // 3800 leaves headroom under Discord's 4096 embed-description limit for the ``` code fence
    .setDescription(`\`\`\`\n${(stack || message).slice(0, 3800)}\n\`\`\``);
  if (aiName) embed.setFooter({ text: aiName });
  return embed;
}

export async function reportError(
  client: Client,
  db: Db,
  context: string,
  error: unknown,
): Promise<void> {
  console.error(`[${context}]`, error);
  const channelId = getErrorChannelId(db);
  if (!channelId) return;
  try {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (channel && 'isSendable' in channel && channel.isSendable()) {
      await channel.send({ embeds: [formatErrorEmbed(context, error, getWorldAiName(db))] });
    }
  } catch (sendError) {
    console.error('Failed to report error to channel:', sendError);
  }
}

let processHandlersInstalled = false;

/**
 * Keep the process alive on operational errors. Process-level errors aren't
 * tied to any one guild's database, so they go to the container logs; per-guild,
 * context-rich errors are reported to that guild's error channel via reportError.
 */
export function installGlobalHandlers(client: Client): void {
  // Once per process, however many clients are built (a refused login builds a second).
  if (!processHandlersInstalled) {
    processHandlersInstalled = true;
    process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
    process.on('uncaughtException', (error) => console.error('[uncaughtException]', error));
  }
  client.on('error', (error) => console.error('[client.error]', error));
  client.on('warn', (info) => console.warn('[client.warn]', info));
}
