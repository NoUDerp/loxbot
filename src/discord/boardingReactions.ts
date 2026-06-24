import type { MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getFlightByMessageId } from '../db/repositories/flights.js';
import { boardFlight, unboardFlight, BOARDING_EMOJI } from '../world/transit.js';

/**
 * React-to-board: a user reacting with the boarding emoji on a shuttle's boarding
 * message boards them; removing the reaction takes them off the manifest.
 */
export async function handleBoardingReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  boarding: boolean,
): Promise<void> {
  // Ignore the bot's own seed reaction.
  if (user.id === reaction.client.user?.id) return;
  try {
    if (reaction.partial) await reaction.fetch();
  } catch {
    return;
  }
  if (reaction.emoji.name !== BOARDING_EMOJI) return;
  const guildId = reaction.message.guildId;
  if (!guildId) return;
  const db = getDb(guildId);
  const flight = getFlightByMessageId(db, reaction.message.id);
  if (!flight || flight.phase !== 'boarding') return;

  if (boarding) {
    const res = boardFlight(db, user.id, flight.route_id, Date.now());
    // If they can't actually board, take their reaction back so it stays honest.
    if (!res.ok) await reaction.users.remove(user.id).catch(() => {});
  } else {
    unboardFlight(db, user.id, flight.route_id);
  }
}
