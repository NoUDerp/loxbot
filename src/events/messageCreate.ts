import { Events, type Message } from 'discord.js';
import { handleCharacterPost } from '../discord/characterPostFlow.js';
import { env } from '../lib/env.js';
import type { BotEvent } from '../lib/loadEvents.js';

/**
 * Messages players type. Only character posts listen (and only with
 * CHARACTER_POSTS on, which is also what asks Discord for these events).
 */
const messageCreate: BotEvent = {
  name: Events.MessageCreate,
  async execute(...args: unknown[]) {
    if (!env.CHARACTER_POSTS) return;
    const message = args[0] as Message;
    await handleCharacterPost(message).catch((err) => console.warn('Character post not handled:', err));
  },
};

export default messageCreate;
