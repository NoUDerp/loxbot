/**
 * Private rooms: what `/room` and `/do` (2026-12-18) both do. The work is done
 * by client-level functions that return the player's reply; `/room`'s
 * handlers only add the reply (and `/room enter`'s private picker).
 */
import { ChannelType, type ChatInputCommandInteraction, type Client } from 'discord.js';
import type { DoHooks, RoomResult } from '../ai/do/execute.js';
import { askChoice } from './reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import {
  addRoomKey,
  createRoom,
  deleteRoom,
  getRoom,
  listRoomsAt,
  listRoomsOwnedAt,
  removeRoomKey,
} from '../db/repositories/rooms.js';
import { canEnterRoom, ROOM_NAME_MAX } from '../world/rooms.js';
import { currentRoom, enterRoomPresence, notInRoomReason } from '../world/roomPresence.js';
import { NOT_TOGETHER, sharedLocation } from '../world/trading.js';
import { addRoomMember, removeRoomMember } from './roomThreads.js';
import type { Db, RoomRow } from '../types.js';

const done = (reply: string): RoomResult => ({ ok: true, reply });
const no = (reply: string): RoomResult => ({ ok: false, reply });

function resolveOwnedRoom(
  db: Db,
  userId: string,
): { locationId: string; room: RoomRow | null } | { locationId: null; room: null } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { locationId: null, room: null };
  }
  const locationId = player.current_location_id;
  const room = listRoomsOwnedAt(db, userId, locationId)[0] ?? null;
  return { locationId, room };
}

/** A new private thread in the location channel, the owner added. */
export async function createRoomFor(client: Client, db: Db, userId: string, name: string): Promise<RoomResult> {
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) return no('You must be at a location.');
  if (room) return no('You already own a room here.');
  const channel = await client.channels.fetch(locationId).catch(() => null);
  if (channel?.type !== ChannelType.GuildText) return no('You must be at a location.');
  const thread = await channel.threads
    .create({ name: name.slice(0, ROOM_NAME_MAX), type: ChannelType.PrivateThread, invitable: false })
    .catch(() => null);
  if (!thread) return no("Couldn't create the room — check my thread permissions.");
  await thread.members.add(userId).catch(() => {});
  createRoom(db, { threadId: thread.id, locationId, ownerId: userId, name });
  return done(`Created your room "${name}".`);
}

/** Into a room here, checked again (the player may have moved, or lost the key). */
export async function enterRoomFor(client: Client, db: Db, userId: string, threadId: string): Promise<RoomResult> {
  const room = getRoom(db, threadId);
  const check = room ? canEnterRoom(db, userId, room, getPlayer(db, userId)?.current_location_id ?? null) : { ok: false, reason: 'That room no longer exists.' };
  if (!room || !check.ok) return no(check.reason ?? "You can't enter that room.");
  await addRoomMember(client, room.thread_id, userId);
  // In it now (2026-12-20): its own people and lines, until they act in the place's channel or move on.
  enterRoomPresence(db, userId, room.thread_id, Date.now());
  return done(`Entered "${room.name}": <#${room.thread_id}>. A command used in <#${room.location_id}> takes you back out.`);
}

/** The rooms here the player may enter. */
export function enterableRooms(db: Db, userId: string): RoomRow[] {
  const locationId = getPlayer(db, userId)?.current_location_id;
  return locationId ? listRoomsAt(db, locationId).filter((r) => canEnterRoom(db, userId, r, locationId).ok) : [];
}

export async function disbandRoomFor(client: Client, db: Db, userId: string): Promise<RoomResult> {
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) return no('You must be at a location.');
  if (!room) return no("You don't own a room here.");
  const thread = await client.channels.fetch(room.thread_id).catch(() => null);
  if (thread?.isThread()) await thread.delete().catch(() => {});
  deleteRoom(db, room.thread_id);
  return done('Room disbanded.');
}

/** A key to the player's room here given, or taken back (and its holder taken out of the thread). */
export async function roomKeyFor(client: Client, db: Db, userId: string, targetId: string, action: 'grant' | 'revoke'): Promise<RoomResult> {
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) return no('You must be at a location.');
  if (!room) return no("You don't own a room here.");
  if (action === 'grant') {
    if (targetId === userId) return no('You can always enter your own room.');
    // Follows the room (2026-12-20): only someone here with you, in the same room or both out in the main area.
    // The same words for another place, another area or no character, so no room is named. Taking a key back
    // (below) works on anyone, wherever they are.
    if (!sharedLocation(db, userId, targetId)) {
      // In their own room everyone with them already holds a key, so say where keys can be given (review). It names
      // nothing the owner doesn't know.
      const inOwn = currentRoom(db, userId)?.thread_id === room.thread_id;
      return no(inOwn ? `${NOT_TOGETHER} You're in your room: give keys from <#${room.location_id}>.` : NOT_TOGETHER);
    }
    addRoomKey(db, room.thread_id, targetId);
    return done(`Gave <@${targetId}> a key. They can \`/room enter\` here.`);
  }
  removeRoomKey(db, room.thread_id, targetId);
  await removeRoomMember(client, room.thread_id, targetId);
  return done(`Revoked <@${targetId}>'s key.`);
}

/** `/do`'s room hooks: the same functions. */
export function roomHooks(client: Client, db: Db): DoHooks['room'] {
  return {
    create: (userId, name) => createRoomFor(client, db, userId, name),
    enter: (userId, threadId) => enterRoomFor(client, db, userId, threadId),
    disband: (userId) => disbandRoomFor(client, db, userId),
    key: (userId, targetId, action) => roomKeyFor(client, db, userId, targetId, action),
  };
}

export async function runRoomCreate(interaction: ChatInputCommandInteraction, name: string): Promise<void> {
  await interaction.editReply((await createRoomFor(interaction.client, getDb(interaction.guildId!), interaction.user.id, name)).reply);
}

export async function runRoomEnter(interaction: ChatInputCommandInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.editReply('You must /register and be at a location.');
    return;
  }
  const enterable = enterableRooms(db, userId);
  if (enterable.length === 0) {
    await interaction.editReply('There are no rooms here you can enter.');
    return;
  }
  if (enterable.length === 1) {
    await interaction.editReply((await enterRoomFor(interaction.client, db, userId, enterable[0].thread_id)).reply);
    return;
  }
  // Private: the list would show everyone which rooms you can get into.
  const threadId = await askChoice(interaction, 'Which room do you want to enter?', enterable.map((r) => ({ label: r.name, value: r.thread_id })), { private: true });
  if (!threadId) {
    await interaction.editReply({ content: 'Room entry cancelled (timed out).', components: [] });
    return;
  }
  try {
    await interaction.editReply({ content: (await enterRoomFor(interaction.client, db, userId, threadId)).reply, components: [] });
  } catch {
    await interaction.editReply({ content: 'Something went wrong entering the room.', components: [] }).catch(() => {});
  }
}

export async function runRoomDisband(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.editReply((await disbandRoomFor(interaction.client, getDb(interaction.guildId!), interaction.user.id)).reply);
}

export async function runRoomKey(interaction: ChatInputCommandInteraction, action: 'grant' | 'revoke'): Promise<void> {
  const target = interaction.options.getUser('user', true).id;
  const db = getDb(interaction.guildId!);
  // Giving a key, typed in a room's thread the owner can't be in (2026-12-20), as /give, /steal and /accuse.
  const outside = action === 'grant' && interaction.channelId ? notInRoomReason(db, interaction.user.id, interaction.channelId) : null;
  if (outside) {
    await interaction.editReply(`${outside} Nothing was done.`);
    return;
  }
  await interaction.editReply((await roomKeyFor(interaction.client, db, interaction.user.id, target, action)).reply);
}
