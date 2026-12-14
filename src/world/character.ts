import { getLocation } from '../db/repositories/locations.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { getBalance, getCharacterProfile, getPlayer, setCharacterProfile } from '../db/repositories/players.js';
import { getMood } from './mood.js';
import type { CharacterSheet, Db } from '../types.js';

/** Character names are server nicknames, which Discord caps at 32 characters. */
export const CHARACTER_NAME_MAX = 32;

/** Why a player-chosen character name can't be used (in words after "That name"), or null. Free. */
export function characterNameProblem(db: Db, name: string): string | null {
  const n = name.trim();
  if (!n) return 'is empty';
  if (Array.from(n).length > CHARACTER_NAME_MAX) return `is longer than ${CHARACTER_NAME_MAX} characters`;
  return profileTextProblem(db, n);
}

export function editCharacter(
  db: Db,
  userId: string,
  fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null },
): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') {
    return { ok: false, reason: 'You have not registered a character yet.' };
  }
  const nameProblem = fields.name !== undefined ? characterNameProblem(db, fields.name) : null;
  if (nameProblem) return { ok: false, reason: `That name ${nameProblem}. Nothing was changed.` };
  const bioProblem = fields.bio ? profileTextProblem(db, fields.bio) : null;
  if (bioProblem) return { ok: false, reason: `Your bio ${bioProblem}. Nothing was changed.` };
  setCharacterProfile(db, userId, fields); // species is not an accepted field → can never change
  return { ok: true };
}

export function buildCharacterSheet(db: Db, userId: string): CharacterSheet | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return null;
  const prof = getCharacterProfile(db, userId);
  const locationName = player.current_location_id
    ? getLocation(db, player.current_location_id)?.name ?? null
    : null;
  return {
    name: player.character_name,
    species: player.species,
    pronouns: prof?.pronouns ?? null,
    origin: prof?.origin ?? null,
    demeanor: prof?.demeanor ?? null,
    bio: prof?.bio ?? null,
    portraitUrl: prof?.portrait_url ?? null,
    balance: getBalance(db, userId),
    locationName,
    mood: getMood(db, userId),
  };
}
