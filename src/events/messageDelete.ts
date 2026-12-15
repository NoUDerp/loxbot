import { Events, type Message, type PartialMessage } from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost } from '../db/repositories/characterPosts.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** A character post deleted any way (a moderator in Discord, the webhook): its record goes too. */
const messageDelete: BotEvent = {
  name: Events.MessageDelete,
  execute(...args: unknown[]) {
    const m = args[0] as Message | PartialMessage;
    // A deleted message's details may be unknown (not cached): forgetting by id is enough.
    if (!m.guildId) return;
    try {
      forgetCharacterPost(getDb(m.guildId), m.id);
    } catch (err) {
      console.warn('Character post record not forgotten:', err);
    }
  },
};

export default messageDelete;
