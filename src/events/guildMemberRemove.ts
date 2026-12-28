import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { refreshPresence } from '../discord/presenceDisplay.js';
import { getPlayer, retirePlayer } from '../db/repositories/players.js';
import { deleteTransit, getTransit } from '../db/repositories/transits.js';
import { deleteSession } from '../db/repositories/miningSessions.js';
import { deleteBooking } from '../db/repositories/shuttleBookings.js';
import { findPassengerRoute, removePassenger } from '../db/repositories/flights.js';
import type { BotEvent } from '../lib/loadEvents.js';
import { forgetFamiliarity } from '../world/familiarity.js';
import { forgetPlayerLines } from '../db/repositories/sceneLines.js';

const guildMemberRemove: BotEvent = {
  name: Events.GuildMemberRemove,
  async execute(...args: unknown[]) {
    const member = args[0] as GuildMember | PartialGuildMember;
    const db = getDb(member.guild.id);
    const player = getPlayer(db, member.id);
    if (!player) return;
    const lastLocation = player.current_location_id;
    if (getTransit(db, member.id)) {
      try {
        buildMovementDeps(member.client, db).cancel(member.id);
      } catch {
        // best-effort timer cancel; DB cleanup must still proceed
      }
      deleteTransit(db, member.id);
    }
    deleteSession(db, member.id);
    // A seat booked ahead, or on a shuttle boarding or in flight, goes with them: else a
    // character made on rejoining would be flown off, or landed elsewhere (review, 2026-12-17).
    deleteBooking(db, member.id);
    const seat = findPassengerRoute(db, member.id);
    if (seat) removePassenger(db, seat, member.id);
    retirePlayer(db, member.id);
    // A character made on rejoining is new: a stranger to everyone, and everyone to it (2026-12-17).
    forgetFamiliarity(db, member.id);
    // Their posts in the scene go too (story memory, 2026-12-27); the narration stays.
    forgetPlayerLines(db, member.id);
    if (lastLocation) await refreshPresence(member.client, db, lastLocation).catch(() => {});
  },
};

export default guildMemberRemove;
