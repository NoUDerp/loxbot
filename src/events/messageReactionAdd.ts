import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from 'discord.js';
import { handleDeleteReaction } from '../discord/postReactions.js';
import { handleReportReaction } from '../discord/reportReactions.js';
import type { BotEvent } from '../lib/loadEvents.js';

const messageReactionAdd: BotEvent = {
  name: Events.MessageReactionAdd,
  async execute(...args: unknown[]) {
    const reaction = args[0] as MessageReaction | PartialMessageReaction;
    const user = args[1] as User | PartialUser;
    await handleReportReaction(reaction, user).catch((err) => console.warn('Report not handled:', err));
    // ❌ on a character post: its author (or a moderator) deletes it (2026-12-17).
    await handleDeleteReaction(reaction, user).catch((err) => console.warn('❌ not handled:', err));
  },
};

export default messageReactionAdd;
