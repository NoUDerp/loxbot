/**
 * `/look` at another character (2026-12-17). Anyone can see the whole
 * profile. Knowing them adds what the sheet doesn't say: their condition, a
 * hint of their wealth, the gear they carry. That is per pair, from time
 * together and what they did together (src/world/familiarity.ts; the user
 * chose it over a general Perception skill). The target notices a look when
 * they know the looker better than the looker knows them. Lines use names,
 * never pronouns. No Discord in here: the command posts.
 */
import { plainName } from '../lib/plainName.js';
import { withheldFromOthers } from '../ai/profile.js';
import { getMoodRow } from '../db/repositories/mood.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';
import { buildCharacterSheet } from './character.js';
import { holderContents } from './inventory.js';
import { gainFromLook, getFamiliarity, noticesLook } from './familiarity.js';
import { currentRoom, roomAfterActing, sameArea } from './roomPresence.js';

/** How well the looker must know them for each thing a look can tell (familiarity.ts names the tiers). */
export const SEES = { condition: 15, wealth: 35, gear: 55, fullCondition: 75 } as const;
/** A looker–target pair posts at most one notice in this time… */
export const NOTICE_EVERY_MS = 60 * 60_000;
/** …and a looker at most one notice, about anyone, in this time (so a newcomer can't fill a channel). */
export const NOTICE_LOOKER_EVERY_MS = 10 * 60_000;
/** What a refusal says, for a character elsewhere as for no one: a look tells nothing about other places. */
export const NO_ONE_HERE = "There's no one by that name here.";
/** Shown for a bio (or pronouns) the safety check keeps back. */
export const WITHHELD = '*Withheld by the safety check.*';
const MAX_GEAR = 3;

/** The profile anyone sees: no balance, mood or location. */
export interface PublicProfile {
  name: string;
  species: string;
  pronouns: string | null;
  origin: string | null;
  demeanor: string | null;
  bio: string | null;
  portraitUrl: string | null;
}

export type LookOutcome =
  | { ok: false; message: string }
  | {
      ok: true;
      profile: PublicProfile;
      lookerName: string;
      /** How well the looker knows them after this look, and what the look added. */
      familiarity: number;
      gained: number;
      insights: string[];
      noticed: boolean;
      locationId: string;
      /** Where a notice goes (2026-12-20): the looker's room's thread, else the place's channel. */
      channelId: string;
    };

/** A look that worked: what `/look` and `/do` show (src/discord/lookCard.ts). */
export type LookSeen = Extract<LookOutcome, { ok: true }>;

/** What the looker is told when the target noticed. */
export const noticedYou = (targetName: string): string => `**${targetName}** noticed you looking.`;

const NEED_CHARACTER ='You need a character in a place to look around: make one with the orientation button or `/register`.';

export function lookAt(db: Db, lookerId: string, targetId: string, now: number): LookOutcome {
  const looker = getPlayer(db, lookerId);
  if (!looker || looker.state !== 'active' || !looker.current_location_id) return { ok: false, message: NEED_CHARACTER };
  if (targetId === lookerId) return { ok: false, message: 'That\'s you: `/character` shows your own sheet.' };
  const target = getPlayer(db, targetId);
  const sheet = target?.state === 'active' ? buildCharacterSheet(db, targetId) : null;
  // Not someone in another room, or in the main area while the looker is in a room (2026-12-20).
  if (!target || !sheet || target.current_location_id !== looker.current_location_id || !sameArea(db, lookerId, targetId)) return { ok: false, message: NO_ONE_HERE };
  const before = getFamiliarity(db, lookerId, targetId);
  // Noticing is decided by how well each knew the other before this look…
  const noticed = noticesLook(db, lookerId, targetId);
  const gained = gainFromLook(db, lookerId, targetId, now);
  // …and a bio or pronouns the safety check refused stay hidden from other players.
  const withheld = withheldFromOthers(db, targetId);
  return {
    ok: true,
    profile: {
      name: sheet.name, species: sheet.species,
      pronouns: withheld.pronouns && sheet.pronouns ? WITHHELD : sheet.pronouns,
      origin: sheet.origin, demeanor: sheet.demeanor,
      bio: withheld.bio && sheet.bio ? WITHHELD : sheet.bio,
      portraitUrl: sheet.portraitUrl,
    },
    lookerName: looker.character_name,
    familiarity: before + gained,
    gained,
    // What the look tells uses the knowing after its gain, so the card's footer and its insights agree.
    insights: insightsAbout(db, targetId, before + gained),
    noticed,
    locationId: looker.current_location_id,
    channelId: currentRoom(db, lookerId)?.thread_id ?? looker.current_location_id,
  };
}

const MOOD_WORDS: Record<'happiness' | 'energy' | 'comfort' | 'sociability', [low: string, high: string]> = {
  happiness: ['seems downcast', 'seems in good spirits'],
  energy: ['looks worn out', 'seems full of energy'],
  comfort: ['looks uncomfortable', 'looks at ease'],
  sociability: ['seems withdrawn', 'seems eager for company'],
};

/** What knowing a character this well adds about them. */
export function insightsAbout(db: Db, targetId: string, knows: number): string[] {
  const name = getPlayer(db, targetId)?.character_name ?? 'They';
  const out: string[] = [];
  if (knows >= SEES.condition) out.push(condition(db, targetId, name, knows >= SEES.fullCondition ? 2 : 1));
  if (knows >= SEES.wealth) out.push(wealth(getBalance(db, targetId), name));
  if (knows >= SEES.gear) out.push(gear(db, targetId, name));
  return out;
}

/** The most marked mood bars (20 or more from 50), most marked first. */
function condition(db: Db, userId: string, name: string, phrases: number): string {
  const mood = getMoodRow(db, userId);
  const marked = (Object.keys(MOOD_WORDS) as (keyof typeof MOOD_WORDS)[])
    .map((bar) => ({ bar, off: mood[bar] - 50 }))
    .filter((b) => Math.abs(b.off) >= 20)
    .sort((a, b) => Math.abs(b.off) - Math.abs(a.off))
    .slice(0, phrases)
    .map((b) => MOOD_WORDS[b.bar][b.off < 0 ? 0 : 1]);
  return marked.length ? `${name} ${marked.join(' and ')}.` : `${name} seems steady enough.`;
}

function wealth(balance: number, name: string): string {
  if (balance < 100) return `${name}'s purse looks nearly empty.`;
  if (balance < 1000) return `${name}'s purse looks light.`;
  if (balance < 5000) return `${name} looks comfortably off.`;
  if (balance < 20_000) return `${name}'s purse looks heavy.`;
  return `${name} carries the look of real wealth.`;
}

function gear(db: Db, userId: string, name: string): string {
  const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
  const names = [...new Set([...instances, ...stacks].filter((i) => getItemDef(db, i.itemId)?.kind === 'gear').map((i) => i.name))];
  return names.length ? `${name} carries: ${names.slice(0, MAX_GEAR).join(', ')}.` : `${name} carries no gear you can see.`;
}

/** The public line when a target notices being looked at. */
/** The notice, as an icon line posted as a card of that bold line alone (2026-12-29); names escaped. */
export const noticeLine = (targetName: string, lookerName: string): string => `👁️ ${plainName(targetName)} notices ${plainName(lookerName)} watching`;

const lastNotice = new WeakMap<Db, Map<string, number>>();

/**
 * Whether a notice may be posted now (and if so, counts it): at most one an
 * hour for a looker–target pair, and one every 10 minutes for a looker. Kept in
 * memory (a restart forgets it); entries older than an hour are dropped.
 */
export function shouldPostNotice(db: Db, lookerId: string, targetId: string, now: number): boolean {
  let seen = lastNotice.get(db);
  if (!seen) lastNotice.set(db, (seen = new Map()));
  for (const [key, at] of seen) if (now - at >= NOTICE_EVERY_MS) seen.delete(key);
  const pair = `${lookerId}:${targetId}`;
  const looker = `${lookerId}:*`;
  const recent = (key: string, ms: number) => { const at = seen.get(key); return at !== undefined && now - at < ms; };
  if (recent(pair, NOTICE_EVERY_MS) || recent(looker, NOTICE_LOOKER_EVERY_MS)) return false;
  seen.set(pair, now);
  seen.set(looker, now);
  return true;
}

interface Here { user_id: string; character_name: string; species: string }

/**
 * The other active characters in the looker's place, by name: in the same private room as the looker, or with
 * them in its main area (2026-12-20). `room`: the looker's area to use (a room's thread id, null for the main
 * area); by default, where they are.
 */
function othersHere(db: Db, lookerId: string, room: string | null = currentRoom(db, lookerId)?.thread_id ?? null): Here[] {
  const here = getPlayer(db, lookerId);
  if (!here || here.state !== 'active' || !here.current_location_id) return [];
  return (db.prepare(
    "SELECT user_id, character_name, species FROM players WHERE state = 'active' AND current_location_id = ? AND user_id != ? ORDER BY character_name COLLATE NOCASE, user_id",
  ).all(here.current_location_id, lookerId) as Here[]).filter((r) => (currentRoom(db, r.user_id)?.thread_id ?? null) === room);
}

/**
 * Autocomplete: the other active characters in the looker's place whose names
 * hold `typed`. Two with the same name are told apart by species.
 */
export function charactersHere(db: Db, lookerId: string, typed: string, channelId?: string): { name: string; value: string }[] {
  // While typing (2026-12-20): where the command will put them, since it hasn't run yet.
  const after = channelId === undefined ? undefined : roomAfterActing(db, lookerId, channelId);
  const rows = after === undefined ? othersHere(db, lookerId) : othersHere(db, lookerId, after);
  const t = typed.trim().toLowerCase();
  const count = (name: string) => rows.filter((r) => r.character_name.toLowerCase() === name.toLowerCase()).length;
  return rows.filter((r) => r.character_name.toLowerCase().includes(t)).slice(0, 25)
    .map((r) => ({ name: (count(r.character_name) > 1 ? `${r.character_name} (${r.species})` : r.character_name).slice(0, 100), value: r.user_id }));
}

/**
 * Whom `who` means: a character in the looker's place, picked from the list
 * (their id) or typed by name (any case); or the looker themself. Nobody
 * elsewhere, even by id, so a look tells nothing about other places.
 */
export function findTarget(db: Db, lookerId: string, who: string): { id: string } | { error: string } {
  const w = who.trim().toLowerCase();
  const me = getPlayer(db, lookerId);
  if (!me || me.state !== 'active' || !me.current_location_id) return { error: NEED_CHARACTER };
  if (w === lookerId || w === me.character_name.toLowerCase()) return { id: lookerId };
  const rows = othersHere(db, lookerId);
  const byId = rows.find((r) => r.user_id === w);
  if (byId) return { id: byId.user_id };
  const byName = rows.filter((r) => r.character_name.toLowerCase() === w);
  if (byName.length > 1) return { error: `More than one character here goes by ${byName[0]!.character_name}: pick one from the list.` };
  return byName.length ? { id: byName[0]!.user_id } : { error: NO_ONE_HERE };
}
