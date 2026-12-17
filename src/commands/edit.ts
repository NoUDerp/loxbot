import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type Message } from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost, latestCharacterPosts } from '../db/repositories/characterPosts.js';
import { editWithForm } from '../discord/postActions.js';
import { readsMessages } from '../lib/intents.js';
import type { Command, Db } from '../types.js';

/** How many of a player's latest posts here to try, past ones deleted while the bot was away. */
const TRIES = 3;
const UNKNOWN_MESSAGE = 10008;
const MENU = 'right-click or long-press it → **Apps** → **Edit character post**';

/**
 * The player's latest character post in this channel (or thread) that still
 * exists, or why not. Only Discord's "Unknown Message" drops a record: any other
 * failure (no access, an outage) says nothing about the post (review, 2026-12-17).
 * Fetched all at once, so the form opens within Discord's 3 seconds.
 */
async function latestPost(interaction: ChatInputCommandInteraction, db: Db): Promise<Message<true> | 'none' | 'unreachable'> {
  const channel = interaction.channel;
  if (!channel || !('messages' in channel)) return 'none';
  const posts = latestCharacterPosts(db, interaction.user.id, interaction.channelId, TRIES);
  const found = await Promise.all(posts.map((p) => channel.messages.fetch(p.messageId).then(
    (m) => (m.inGuild() ? m : 'failed' as const),
    (err: unknown) => ((err as { code?: unknown } | null)?.code === UNKNOWN_MESSAGE ? 'gone' as const : 'failed' as const),
  )));
  for (const [i, got] of found.entries()) {
    if (got === 'failed') return 'unreachable';
    if (got !== 'gone') return got;
    forgetCharacterPost(db, posts[i]!.messageId);
  }
  return 'none';
}

/**
 * `/edit` (2026-12-17): the player's latest character post in this channel, in
 * the same form as the message menu's **Edit character post**. Discord's own
 * Edit doesn't work on a repost. Not deferred: the form must be the first reply.
 */
const edit: Command = {
  data: new SlashCommandBuilder()
    .setName('edit')
    .setDescription('Edit your latest character post in this channel.'),
  defer: false,
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    // Without the text of messages, a fetched post would come back empty; the menu is given its text (review, 2026-12-17).
    const message = readsMessages(interaction.client) ? await latestPost(interaction, db) : 'unreachable';
    if (typeof message === 'string') {
      const content = message === 'none'
        ? `You have no character post in this channel to edit. To edit an older one, ${MENU}.`
        : `I can't open your latest post right now. To edit it, ${MENU}.`;
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      return;
    }
    await editWithForm(interaction, db, message);
  },
};

export default edit;
