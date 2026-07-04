import { Events, type GuildMember } from 'discord.js';
import type { BotEvent } from '../lib/loadEvents.js';
import { greetNewMember } from '../discord/orientation.js';

const guildMemberAdd: BotEvent = {
  name: Events.GuildMemberAdd,
  async execute(...args: unknown[]) {
    const member = args[0] as GuildMember;
    if (member.user.bot) return;
    await greetNewMember(member);
  },
};

export default guildMemberAdd;
