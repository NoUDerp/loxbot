import { getLocation } from '../db/repositories/locations.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { hasWebAddress } from '../ai/lore.js';
import { hyphenatedPronouns, joinsHeAndShe } from '../ai/pronouns.js';
import { getTraitOptions } from '../db/repositories/config.js';
import { getBalance, getCharacterProfile, getPlayer, setCharacterProfile, setSpecies } from '../db/repositories/players.js';
import { speciesExists } from '../db/repositories/species.js';
import { getMood } from './mood.js';
import type { CharacterSheet, Db } from '../types.js';
import { knownBest } from './familiarity.js';

/** Character names are server nicknames, which Discord caps at 32 characters. */
export const CHARACTER_NAME_MAX = 32;

/**
 * A masked link ("[x](…)"), a web address (any "://", or "www."), an invite, or a Discord mention or channel
 * link ("<@…>", "<#…>", "</…>"), or "@everyone"/"@here": a name is posted in lines and cards, where it would show
 * as a link or ping (2026-12-21).
 */
const LINK_SHAPED = /\]\(|:\/\/|\bwww\.|discord(?:app)?\.(?:gg|com\/invite)\/|<[@#/][^>]*>|@(?:everyone|here)\b/i;

/** Why a player-chosen character name can't be used (in words after "That name"), or null. Free. */
export function characterNameProblem(db: Db, name: string): string | null {
  const n = name.trim();
  if (!n) return 'is empty';
  if (Array.from(n).length > CHARACTER_NAME_MAX) return `is longer than ${CHARACTER_NAME_MAX} characters`;
  if (LINK_SHAPED.test(n)) return 'looks like a link or a mention';
  // Names get no classifier; the blocklist joins neighbouring words, so it can't tell this slur from "he/she" (third review).
  if (joinsHeAndShe(n)) return 'contains a word that is not allowed here';
  return profileTextProblem(db, n);
}

/** The longest pronouns a player may type (in characters). */
export const PRONOUNS_MAX = 30;
/** Words, spaces and the marks pronouns are written with: "xe/xem", "she, they", "no pronouns, use my name." */
const PRONOUNS_SHAPE = /^[\p{L}\p{M}\s/,.'’-]+$/u;

/** Hangul fillers: letters to Unicode, blank to the eye — pronouns that look empty on the sheet. */
const BLANK_LETTERS = /[\u115F\u1160\u3164\uFFA0]/u;

/** Whether pronouns are one of the GM's options (case and spacing aside): those are never refused or screened. */
export function pronounsListed(db: Db, pronouns: string): boolean {
  const p = pronouns.trim().toLowerCase();
  return getTraitOptions(db, 'pronouns').some((o) => o.trim().toLowerCase() === p);
}

/**
 * Why typed pronouns can't be saved, or null. Open-ended (2026-12-16): any
 * pronouns, in any script — with a name's word checks, a short length and no
 * marks beyond / , - ' . (no links, mentions, colons or tags). Unless plain
 * pronoun words, they're also screened like a bio before the narrator gets
 * them (`profileStatus`).
 */
export function pronounsProblem(db: Db, pronouns: string): string | null {
  if (Array.from(pronouns).length > PRONOUNS_MAX) return `are longer than ${PRONOUNS_MAX} characters`;
  if (BLANK_LETTERS.test(pronouns)) return 'may not contain blank characters';
  // Marks alone (a variation selector, a lone accent) look blank too.
  if (!/\p{L}/u.test(pronouns)) return 'need at least one letter';
  if (!PRONOUNS_SHAPE.test(pronouns)) return "may only use letters, spaces and / , - ' .";
  // Third review: pronouns joined by a hyphen can make a slur the blocklist can't see (it reads words one by one).
  if (hyphenatedPronouns(pronouns)) return 'may not join pronouns with a hyphen (use /)';
  if (hasWebAddress(pronouns)) return 'may not contain a link';
  return profileTextProblem(db, pronouns)?.replace(/^contains/, 'include') ?? null;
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
  // Pronouns are typed freely; blank means unspecified.
  const pronouns = fields.pronouns === undefined ? undefined : fields.pronouns?.trim() || null;
  // What a player already has, or picks from the GM's list, is never refused: a GM's option may be long or
  // marked ("she/her (fem)"), and a name or bio edit sends the pronouns back unchanged.
  const keeps = (p: string) => p === (getCharacterProfile(db, userId)?.pronouns ?? null) || pronounsListed(db, p);
  const pronounsBad = pronouns && !keeps(pronouns) ? pronounsProblem(db, pronouns) : null;
  if (pronounsBad) return { ok: false, reason: `Your pronouns ${pronounsBad}. Nothing was changed.` };
  setCharacterProfile(db, userId, { ...fields, pronouns }); // species changes only through editTraits
  return { ok: true };
}

export type Trait = 'species' | 'origin' | 'demeanor';

/**
 * Species, origin or demeanor picked again (2026-12-17, `/profile`): only
 * from the server's lists, as at orientation. They reach the narrator's
 * prompt unscreened (src/ai/profile.ts), so no free text is ever taken.
 */
/** Callers keep the profile's screen verdict with `keepScreenThrough` (src/ai/profile.ts): `/profile` does. */
export function editTraits(db: Db, userId: string, fields: Partial<Record<Trait, string>>): { ok: boolean; reason?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return { ok: false, reason: 'You have not registered a character yet.' };
  if (fields.species !== undefined && !speciesExists(db, fields.species)) {
    return { ok: false, reason: "That species isn't on this server's list. Nothing was changed." };
  }
  for (const f of ['origin', 'demeanor'] as const) {
    const v = fields[f];
    if (v !== undefined && !getTraitOptions(db, f).includes(v)) return { ok: false, reason: `That ${f} isn't on this server's list. Nothing was changed.` };
  }
  if (fields.species !== undefined) setSpecies(db, userId, fields.species);
  const { origin, demeanor } = fields;
  if (origin !== undefined || demeanor !== undefined) {
    setCharacterProfile(db, userId, { ...(origin !== undefined ? { origin } : {}), ...(demeanor !== undefined ? { demeanor } : {}) });
  }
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
    knownBest: knownBest(db, userId),
  };
}
