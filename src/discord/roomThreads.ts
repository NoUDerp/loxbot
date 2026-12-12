import type { AnyThreadChannel, Client } from 'discord.js';
import { guestRoomsToEvict } from '../world/rooms.js';
import type { Db } from '../types.js';

async function fetchThread(client: Client, threadId: string): Promise<AnyThreadChannel | null> {
  const channel = await client.channels.fetch(threadId).catch(() => null);
  return channel?.isThread() ? channel : null;
}

/** Discord rejects member changes on archived threads, so reopen first. False if that failed. */
async function reopen(thread: AnyThreadChannel): Promise<boolean> {
  if (!thread.archived) return true;
  return thread.setArchived(false).then(() => true, () => false);
}

/** Best-effort: add a user to a room thread, reopening it if it went quiet and archived. */
export async function addRoomMember(client: Client, threadId: string, userId: string): Promise<void> {
  const thread = await fetchThread(client, threadId);
  if (!thread || !(await reopen(thread))) return;
  await thread.members.add(userId).catch(() => {});
}

/** Best-effort: remove a user from a room thread; an archived thread is put back to sleep after. */
export async function removeRoomMember(client: Client, threadId: string, userId: string): Promise<void> {
  const thread = await fetchThread(client, threadId);
  if (!thread) return;
  const wasArchived = thread.archived;
  if (!(await reopen(thread))) return;
  await thread.members.remove(userId).catch(() => {});
  if (wasArchived) await thread.setArchived(true).catch(() => {});
}

/** Best-effort: remove a user from every room thread they're a guest of at a location. */
export async function evictGuestFromRooms(client: Client, db: Db, userId: string, locationId: string): Promise<void> {
  for (const threadId of guestRoomsToEvict(db, userId, locationId)) {
    await removeRoomMember(client, threadId, userId);
  }
}
