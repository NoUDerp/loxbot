import { SlashCommandBuilder } from 'discord.js';
import { runRoomCreate, runRoomDisband, runRoomEnter, runRoomKey } from '../discord/roomFlow.js';
import type { Command } from '../types.js';
import { ROOM_NAME_MAX } from '../world/rooms.js';

const room: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('room')
    .setDescription('Manage your private room at your current location.')
    .addSubcommand((s) => s.setName('create').setDescription('Create a private room here')
      .addStringOption((o) => o.setName('name').setDescription('Name of the room').setRequired(true).setMaxLength(ROOM_NAME_MAX)))
    .addSubcommand((s) => s.setName('enter').setDescription('Enter a room here you have a key to'))
    .addSubcommand((s) => s.setName('disband').setDescription('Disband your room here'))
    .addSubcommand((s) => s.setName('key').setDescription('Give someone here with you a key to your room')
      .addUserOption((o) => o.setName('user').setDescription('The user to give a key to').setRequired(true)))
    .addSubcommand((s) => s.setName('revoke').setDescription("Revoke someone's key to your room here")
      .addUserOption((o) => o.setName('user').setDescription('The user to revoke').setRequired(true))),
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      await runRoomCreate(interaction, interaction.options.getString('name', true));
      return;
    }
    if (sub === 'enter') {
      await runRoomEnter(interaction);
      return;
    }
    if (sub === 'disband') {
      await runRoomDisband(interaction);
      return;
    }
    if (sub === 'key') {
      await runRoomKey(interaction, 'grant');
      return;
    }
    await runRoomKey(interaction, 'revoke');
  },
};
export default room;
