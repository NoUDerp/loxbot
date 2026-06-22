import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { getPlayer, retirePlayer } from '../db/repositories/players.js';
import { deleteTransit, getTransit } from '../db/repositories/transits.js';
import { deleteSession } from '../db/repositories/miningSessions.js';
import type { BotEvent } from '../lib/loadEvents.js';

const guildMemberRemove: BotEvent = {
  name: Events.GuildMemberRemove,
  async execute(...args: unknown[]) {
    const member = args[0] as GuildMember | PartialGuildMember;
    const db = getDb();
    if (!getPlayer(db, member.id)) return;
    if (getTransit(db, member.id)) {
      try {
        buildMovementDeps(member.client, db).cancel(member.id);
      } catch {
        // best-effort timer cancel; DB cleanup must still proceed
      }
      deleteTransit(db, member.id);
    }
    deleteSession(db, member.id);
    retirePlayer(db, member.id);
  },
};

export default guildMemberRemove;
