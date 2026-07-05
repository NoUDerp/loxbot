import { ChannelType, type ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { addRoomKey, createRoom, deleteRoom, listRoomsOwnedAt, removeRoomKey } from '../db/repositories/rooms.js';
import type { Db, RoomRow } from '../types.js';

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

export async function runRoomCreate(interaction: ChatInputCommandInteraction, name: string): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) {
    await interaction.editReply('You must be at a location.');
    return;
  }
  if (room) {
    await interaction.editReply('You already own a room here.');
    return;
  }
  const channel = await interaction.client.channels.fetch(locationId).catch(() => null);
  if (channel?.type !== ChannelType.GuildText) {
    await interaction.editReply('You must be at a location.');
    return;
  }
  const thread = await channel.threads
    .create({ name: name.slice(0, 100), type: ChannelType.PrivateThread, invitable: false })
    .catch(() => null);
  if (!thread) {
    await interaction.editReply("Couldn't create the room — check my thread permissions.");
    return;
  }
  await thread.members.add(userId).catch(() => {});
  createRoom(db, { threadId: thread.id, locationId, ownerId: userId, name });
  await interaction.editReply(`Created your room "${name}".`);
}

export async function runRoomEnter(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.editReply({ content: 'Entering rooms is not available yet.' });
}

export async function runRoomDisband(interaction: ChatInputCommandInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) {
    await interaction.editReply('You must be at a location.');
    return;
  }
  if (!room) {
    await interaction.editReply("You don't own a room here.");
    return;
  }
  const thread = await interaction.client.channels.fetch(room.thread_id).catch(() => null);
  if (thread?.isThread()) {
    await thread.delete().catch(() => {});
  }
  deleteRoom(db, room.thread_id);
  await interaction.editReply('Room disbanded.');
}

export async function runRoomKey(interaction: ChatInputCommandInteraction, action: 'grant' | 'revoke'): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const { locationId, room } = resolveOwnedRoom(db, userId);
  if (!locationId) {
    await interaction.editReply('You must be at a location.');
    return;
  }
  if (!room) {
    await interaction.editReply("You don't own a room here.");
    return;
  }
  const target = interaction.options.getUser('user', true).id;
  if (action === 'grant') {
    addRoomKey(db, room.thread_id, target);
    await interaction.editReply(`Gave <@${target}> a key. They can \`/room enter\` here.`);
    return;
  }
  removeRoomKey(db, room.thread_id, target);
  const thread = await interaction.client.channels.fetch(room.thread_id).catch(() => null);
  if (thread?.isThread()) {
    await thread.members.remove(target).catch(() => {});
  }
  await interaction.editReply(`Revoked <@${target}>'s key.`);
}
