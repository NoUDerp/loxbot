import type { Client } from 'discord.js';
import { guestRoomsToEvict } from '../world/rooms.js';
import type { Db } from '../types.js';

/** Best-effort: remove a user from every room thread they're a guest of at a location. */
export async function evictGuestFromRooms(client: Client, db: Db, userId: string, locationId: string): Promise<void> {
  for (const threadId of guestRoomsToEvict(db, userId, locationId)) {
    const thread = await client.channels.fetch(threadId).catch(() => null);
    if (thread?.isThread()) await thread.members.remove(userId).catch(() => {});
  }
}
