import {
  ActionRowBuilder,
  ChannelType,
  ComponentType,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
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
import { canEnterRoom } from '../world/rooms.js';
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

async function joinRoom(
  interaction: ChatInputCommandInteraction,
  room: RoomRow,
  opts: { fromPicker: boolean },
): Promise<void> {
  const thread = await interaction.client.channels.fetch(room.thread_id).catch(() => null);
  if (thread?.isThread()) {
    await thread.members.add(interaction.user.id).catch(() => {});
  }
  await interaction.editReply({
    content: `Entered "${room.name}".`,
    ...(opts.fromPicker ? { components: [] } : {}),
  });
}

export async function runRoomEnter(interaction: ChatInputCommandInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.editReply('You must /register and be at a location.');
    return;
  }
  const locationId = player.current_location_id;
  const enterable = listRoomsAt(db, locationId).filter((r) => canEnterRoom(db, userId, r, locationId).ok);

  if (enterable.length === 0) {
    await interaction.editReply('There are no rooms here you can enter.');
    return;
  }

  if (enterable.length === 1) {
    await joinRoom(interaction, enterable[0], { fromPicker: false });
    return;
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId('room:enter')
    .setPlaceholder('Which room?')
    .addOptions(enterable.map((r) => ({ label: r.name, value: r.thread_id })));

  await interaction.editReply({
    content: 'Which room do you want to enter?',
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
  });

  const reply = await interaction.fetchReply();
  let threadId: string | undefined;

  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.StringSelect,
    time: 60_000,
    filter: (i) => i.user.id === interaction.user.id,
  });

  collector.on('collect', async (i) => {
    threadId = i.values[0];
    await i.deferUpdate();
    collector.stop('ready');
  });

  collector.on('end', async (_collected, reason) => {
    try {
      if (reason !== 'ready' || !threadId) {
        await interaction.editReply({ content: 'Room entry cancelled (timed out).', components: [] });
        return;
      }
      const room = getRoom(db, threadId);
      const fresh = getPlayer(db, interaction.user.id);
      const check = room ? canEnterRoom(db, userId, room, fresh?.current_location_id ?? null) : { ok: false, reason: 'That room no longer exists.' };
      if (!room || !check.ok) {
        await interaction.editReply({ content: check.reason ?? "You can't enter that room.", components: [] });
        return;
      }
      await joinRoom(interaction, room, { fromPicker: true });
    } catch {
      await interaction.editReply({ content: 'Something went wrong entering the room.', components: [] }).catch(() => {});
    }
  });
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
