import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getLocation } from '../db/repositories/locations.js';
import { getSpawnLocationId } from '../db/repositories/config.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { speciesExists } from '../db/repositories/species.js';
import { makeVisibilityFns } from '../discord/visibility.js';
import { recordDiscovery } from '../world/discovery.js';
import type { Command, Db } from '../types.js';

export function registerCharacter(
  db: Db,
  input: { userId: string; name: string; species: string; now: number },
): { ok: boolean; message: string; spawnId?: string } {
  const existing = getPlayer(db, input.userId);
  if (existing && existing.state === 'active') {
    return { ok: false, message: 'You already have a character.' };
  }
  if (!speciesExists(db, input.species)) {
    return { ok: false, message: `Unknown species "${input.species}".` };
  }
  const spawnId = getSpawnLocationId(db);
  if (!spawnId || getLocation(db, spawnId)?.state !== 'active') {
    return { ok: false, message: 'No spawn location is configured. Ask a GM to set one.' };
  }
  createPlayer(db, {
    userId: input.userId,
    characterName: input.name,
    species: input.species,
    locationId: spawnId,
    now: input.now,
  });
  return { ok: true, message: `Welcome, ${input.name}.`, spawnId };
}

const register: Command = {
  data: new SlashCommandBuilder()
    .setName('register')
    .setDescription('Create your character and enter the world.')
    .addStringOption((o) =>
      o.setName('name').setDescription('Your character name').setRequired(true),
    )
    .addStringOption((o) =>
      o
        .setName('species')
        .setDescription('Your species')
        .setRequired(true)
        .setAutocomplete(true),
    ),
  async execute(interaction) {
    const db = getDb();
    const name = interaction.options.getString('name', true);
    const species = interaction.options.getString('species', true);
    const result = registerCharacter(db, {
      userId: interaction.user.id,
      name,
      species,
      now: Date.now(),
    });
    if (!result.ok) {
      await interaction.reply({ content: result.message, ephemeral: true });
      return;
    }
    const { grantView } = makeVisibilityFns(interaction.client);
    await grantView(interaction.user.id, result.spawnId!);
    try {
      recordDiscovery(db, interaction.user.id, result.spawnId!, Date.now());
    } catch (error) {
      console.error('recordDiscovery (register) failed:', error);
    }
    await interaction.reply({ content: result.message, ephemeral: true });
  },
};

// Species autocomplete is served by the interactionCreate handler (Task 16).
export default register;
