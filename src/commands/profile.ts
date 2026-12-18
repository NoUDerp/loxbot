import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { runProfileEditor } from '../discord/profileEditor.js';
import type { Command } from '../types.js';

export { CLOSED, profileComponents } from '../discord/profileEditor.js';

/**
 * `/profile` (2026-12-17, the user: "the capability to edit one's profile, at
 * least the characteristics and description"): the editor in
 * src/discord/profileEditor.ts. `/do` opens the same editor when a player asks
 * it to change their profile (2026-12-18).
 */
const profile: Command = {
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Change your character: species, origin, demeanor, name, pronouns, bio and portrait.'),
  async execute(interaction) {
    await runProfileEditor(interaction, getDb(interaction.guildId!), interaction.user.id);
  },
};

export default profile;
