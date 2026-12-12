import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from 'discord.js';
import { handleBoardingReaction } from '../discord/boardingReactions.js';
import { handleReportReaction } from '../discord/reportReactions.js';
import type { BotEvent } from '../lib/loadEvents.js';

const messageReactionAdd: BotEvent = {
  name: Events.MessageReactionAdd,
  async execute(...args: unknown[]) {
    const reaction = args[0] as MessageReaction | PartialMessageReaction;
    const user = args[1] as User | PartialUser;
    await handleBoardingReaction(reaction, user, true);
    await handleReportReaction(reaction, user).catch((err) => console.warn('Report not handled:', err));
  },
};

export default messageReactionAdd;
