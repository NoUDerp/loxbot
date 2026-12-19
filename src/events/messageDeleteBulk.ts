import { Events, type Collection, type Message, type PartialMessage, type Snowflake } from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost } from '../db/repositories/characterPosts.js';
import { forgetSceneLines } from '../db/repositories/sceneLines.js';
import type { BotEvent } from '../lib/loadEvents.js';

/** A purge: the records of any character posts in it go too, and its narration lines leave the scene so far. */
const messageDeleteBulk: BotEvent = {
  name: Events.MessageBulkDelete,
  execute(...args: unknown[]) {
    const messages = args[0] as Collection<Snowflake, Message | PartialMessage>;
    const guildId = messages.first()?.guildId;
    if (!guildId) return;
    try {
      const db = getDb(guildId);
      for (const id of messages.keys()) forgetCharacterPost(db, id);
      forgetSceneLines(db, [...messages.keys()]);
    } catch (err) {
      console.warn('Character post records not forgotten:', err);
    }
  },
};

export default messageDeleteBulk;
