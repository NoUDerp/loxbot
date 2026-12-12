import { getLocation } from '../db/repositories/locations.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { getBalance, getCharacterProfile, getPlayer, setCharacterProfile } from '../db/repositories/players.js';
import { getMood } from './mood.js';
import type { CharacterSheet, Db } from '../types.js';

export function editCharacter(
  db: Db,
  userId: string,
  fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null },
): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') {
    return { ok: false, reason: 'You have not registered a character yet.' };
  }
  for (const [label, text] of [['That name', fields.name], ['Your bio', fields.bio]] as const) {
    const problem = text ? profileTextProblem(db, text) : null;
    if (problem) return { ok: false, reason: `${label} ${problem}. Nothing was changed.` };
  }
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
