import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from 'discord.js';
import { handleBoardingReaction } from '../discord/boardingReactions.js';
import type { BotEvent } from '../lib/loadEvents.js';

const messageReactionAdd: BotEvent = {
  name: Events.MessageReactionAdd,
  async execute(...args: unknown[]) {
    await handleBoardingReaction(
      args[0] as MessageReaction | PartialMessageReaction,
      args[1] as User | PartialUser,
      true,
    );
  },
};

export default messageReactionAdd;
