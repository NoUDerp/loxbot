import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { createPlayer, getPlayer, setCharacterProfile, setBalance } from '../db/repositories/players.js';
import { getStarterBalance } from '../db/repositories/config.js';
import { upsertMood, setLastPlayAt } from '../db/repositories/mood.js';
import { speciesExists } from '../db/repositories/species.js';
import { makeVisibilityFns } from '../discord/visibility.js';
import { refreshPresence } from '../discord/presenceDisplay.js';
import { recordDiscovery } from '../world/discovery.js';
import { startingPlacement } from '../world/prison.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { CHARACTER_NAME_MAX, characterNameProblem, pronounsListed, pronounsProblem } from '../world/character.js';
import { postsAsCharacterNow } from '../world/characterPosts.js';
import { readsMessages } from '../lib/intents.js';
import type { Command, Db } from '../types.js';

export function registerCharacter(
  db: Db,
  input: {
    userId: string;
    name: string;
    species: string;
    now: number;
    profile?: { bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null };
  },
  rng: () => number,
): { ok: boolean; message: string; spawnId?: string; imprisoned?: boolean } {
  const existing = getPlayer(db, input.userId);
  if (existing && existing.state === 'active') {
    return { ok: false, message: 'You already have a character.' };
  }
  if (!speciesExists(db, input.species)) {
    return { ok: false, message: `Unknown species "${input.species}".` };
  }
  const nameProblem = characterNameProblem(db, input.name);
  if (nameProblem) return { ok: false, message: `That name ${nameProblem}. Please choose another.` };
  const bioProblem = input.profile?.bio ? profileTextProblem(db, input.profile.bio) : null;
  if (bioProblem) return { ok: false, message: `Your bio ${bioProblem}. Please change it.` };
  // Pronouns are typed freely in orientation's form (2026-12-16): a GM-listed option always stands.
  const pronouns = input.profile?.pronouns === undefined ? undefined : input.profile.pronouns?.trim() || null;
  const pronounsBad = pronouns && !pronounsListed(db, pronouns) ? pronounsProblem(db, pronouns) : null;
  if (pronounsBad) return { ok: false, message: `Your pronouns ${pronounsBad}. Please change them.` };
  const placement = startingPlacement(db, rng);
  if (!placement) {
    return { ok: false, message: 'No starting location is configured. Ask a GM to set one.' };
  }
  createPlayer(db, {
    userId: input.userId,
    characterName: input.name,
    species: input.species,
    locationId: placement.locationId,
    imprisoned: placement.imprisoned,
    now: input.now,
  });
  if (input.profile) {
    setCharacterProfile(db, input.userId, { ...input.profile, pronouns });
  }
  setBalance(db, input.userId, getStarterBalance(db));
  upsertMood(db, input.userId, { happiness: 50, energy: 50, comfort: 50, sociability: 50 });
  setLastPlayAt(db, input.userId, 0);
  const message = placement.imprisoned
    ? `Welcome, ${input.name}. You come to in a holding cell.`
    : `Welcome, ${input.name}.`;
  return { ok: true, message, spawnId: placement.locationId, imprisoned: placement.imprisoned };
}

/**
 * Where a new character starts, as a channel link, and what to do there
 * (2026-12-17: players weren't sure where they were after orientation).
 */
export function whereToStart(spawnId: string, imprisoned: boolean, postsAsCharacter = false): string {
  const where = imprisoned
    ? `Your cell is <#${spawnId}>: go there to begin. Until you're released, \`/move\` reaches only the prison's places; \`/character\` shows your sheet.`
    : `You're in <#${spawnId}>: go there to begin. Its pinned roster shows who's here; `
      + "`/move` takes you onward, `/map` shows the places you've found, and `/character` shows your sheet.";
  // Character posts are on by default (2026-12-17): say so before a first message vanishes.
  return postsAsCharacter
    ? `${where}\n\nYour messages in game channels are reposted as your character, and the narrator remembers them as part of the scene. Start one with \`\\\` to speak as yourself, or turn it off on \`/character\`.`
    : where;
}

const register: Command = {
  data: new SlashCommandBuilder()
    .setName('register')
    .setDescription('Create your character and enter the world.')
    .addStringOption((o) => o.setName('name').setDescription('Your character name').setRequired(true).setMaxLength(CHARACTER_NAME_MAX))
    .addStringOption((o) => o.setName('species').setDescription('Your species').setRequired(true).setAutocomplete(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const name = interaction.options.getString('name', true);
    const species = interaction.options.getString('species', true);
    const result = registerCharacter(db, { userId: interaction.user.id, name, species, now: Date.now() }, Math.random);
    if (!result.ok || !result.spawnId) {
      await interaction.editReply({ content: result.message });
      return;
    }
    const { grantView } = makeVisibilityFns(interaction.client);
    await grantView(interaction.user.id, result.spawnId);
    try {
      recordDiscovery(db, interaction.user.id, result.spawnId, Date.now());
    } catch (error) {
      console.error('recordDiscovery (register) failed:', error);
    }
    await refreshPresence(interaction.client, db, result.spawnId).catch(() => {});
    const posts = postsAsCharacterNow(db, interaction.user.id, readsMessages(interaction.client));
    await interaction.editReply({ content: `${result.message}\n\n${whereToStart(result.spawnId, !!result.imprisoned, posts)}` });
  },
};

export default register;
