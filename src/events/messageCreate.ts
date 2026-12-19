import { Events, type Message } from 'discord.js';
import { handleCharacterPost } from '../discord/characterPostFlow.js';
import { env } from '../lib/env.js';
import { readsMessages } from '../lib/intents.js';
import type { BotEvent } from '../lib/loadEvents.js';

/**
 * Messages players type. Only character posts listen, with CHARACTER_POSTS on
 * and the bot reading their text: the events always arrive (for deletions,
 * 2026-12-19), but without Message Content — off, or refused at login — they
 * carry no text, and character posts must never act on an empty message.
 */
const messageCreate: BotEvent = {
  name: Events.MessageCreate,
  async execute(...args: unknown[]) {
    if (!env.CHARACTER_POSTS) return;
    const message = args[0] as Message;
    if (!readsMessages(message.client)) return;
    await handleCharacterPost(message).catch((err) => console.warn('Character post not handled:', err));
  },
};

export default messageCreate;
