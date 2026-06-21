import { type Client, EmbedBuilder } from 'discord.js';
import { getErrorChannelId } from '../db/repositories/config.js';
import type { Db } from '../types.js';

export function formatErrorEmbed(context: string, error: unknown): EmbedBuilder {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack ?? '' : '';
  return new EmbedBuilder()
    .setTitle(`⚠️ Error: ${context}`.slice(0, 256))
    .setColor(0xff5555)
    // 3800 leaves headroom under Discord's 4096 embed-description limit for the ``` code fence
    .setDescription(`\`\`\`\n${(stack || message).slice(0, 3800)}\n\`\`\``);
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
      await channel.send({ embeds: [formatErrorEmbed(context, error)] });
    }
  } catch (sendError) {
    console.error('Failed to report error to channel:', sendError);
  }
}

/** Keep the process alive on operational errors; report them. */
export function installGlobalHandlers(client: Client, db: Db): void {
  process.on('unhandledRejection', (reason) => {
    void reportError(client, db, 'unhandledRejection', reason);
  });
  process.on('uncaughtException', (error) => {
    void reportError(client, db, 'uncaughtException', error);
  });
  client.on('error', (error) => {
    void reportError(client, db, 'client.error', error);
  });
  client.on('warn', (info) => console.warn('[client.warn]', info));
}
