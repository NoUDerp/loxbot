import { Events, type Message, type PartialMessage } from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost } from '../db/repositories/characterPosts.js';
import { forgetSceneLine } from '../db/repositories/sceneLines.js';
import type { BotEvent } from '../lib/loadEvents.js';

/**
 * A character post deleted any way (a moderator in Discord, the webhook): its
 * record goes too. So does a deleted narration line's place in the scene so far
 * (2026-12-19), so the narrator stops carrying on from it.
 */
const messageDelete: BotEvent = {
  name: Events.MessageDelete,
  execute(...args: unknown[]) {
    const m = args[0] as Message | PartialMessage;
    // A deleted message's details may be unknown (not cached): forgetting by id is enough.
    if (!m.guildId) return;
    try {
      const db = getDb(m.guildId);
      forgetCharacterPost(db, m.id);
      forgetSceneLine(db, m.id);
    } catch (err) {
      console.warn('Character post record not forgotten:', err);
    }
  },
};

export default messageDelete;
