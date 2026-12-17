/**
 * `/look` at another character (2026-12-17). Anyone can see the whole
 * profile. Perception adds what the sheet doesn't say: their condition, a hint
 * of their wealth, the gear they carry. It also decides whether the target
 * notices: they do if their Perception is higher than the looker's. Lines use
 * names, never pronouns. No Discord in here: the command posts.
 */
import { getMoodRow } from '../db/repositories/mood.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';
import { buildCharacterSheet } from './character.js';
import { holderContents } from './inventory.js';
import { gainFromLooking, getSkill } from './skills.js';

/** Perception needed for each thing a look can tell. */
export const SEES = { condition: 15, wealth: 35, gear: 55, fullCondition: 75 } as const;
/** A looker–target pair posts at most one notice in this time. */
export const NOTICE_EVERY_MS = 60 * 60_000;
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
      /** The looker's Perception after this look, and what the look added. */
      perception: number;
      gained: number;
      insights: string[];
      noticed: boolean;
      locationId: string;
    };

export function lookAt(db: Db, lookerId: string, targetId: string, now: number): LookOutcome {
  const looker = getPlayer(db, lookerId);
  if (!looker || looker.state !== 'active' || !looker.current_location_id) {
    return { ok: false, message: "You need a character in a place to look around: make one with the orientation button or `/register`." };
  }
  if (targetId === lookerId) return { ok: false, message: 'That\'s you: `/character` shows your own sheet.' };
  const target = getPlayer(db, targetId);
  const sheet = target?.state === 'active' ? buildCharacterSheet(db, targetId) : null;
  if (!target || !sheet) return { ok: false, message: "There's no one by that name to look at." };
  if (target.current_location_id !== looker.current_location_id) {
    return { ok: false, message: `${target.character_name} isn't here.` };
  }
  const before = getSkill(db, lookerId, 'perception');
  const noticed = getSkill(db, targetId, 'perception') > before;
  const gained = gainFromLooking(db, lookerId, targetId, now);
  return {
    ok: true,
    profile: {
      name: sheet.name, species: sheet.species, pronouns: sheet.pronouns, origin: sheet.origin,
      demeanor: sheet.demeanor, bio: sheet.bio, portraitUrl: sheet.portraitUrl,
    },
    lookerName: looker.character_name,
    perception: before + gained,
    gained,
    // What this look tells is read with the Perception the looker came with.
    insights: insightsAbout(db, targetId, before),
    noticed,
    locationId: looker.current_location_id,
  };
}

const MOOD_WORDS: Record<'happiness' | 'energy' | 'comfort' | 'sociability', [low: string, high: string]> = {
  happiness: ['seems downcast', 'seems in good spirits'],
  energy: ['looks worn out', 'seems full of energy'],
  comfort: ['looks uncomfortable', 'looks at ease'],
  sociability: ['seems withdrawn', 'seems eager for company'],
};

/** What Perception adds about a character, at these points. */
export function insightsAbout(db: Db, targetId: string, perception: number): string[] {
  const name = getPlayer(db, targetId)?.character_name ?? 'They';
  const out: string[] = [];
  if (perception >= SEES.condition) out.push(condition(db, targetId, name, perception >= SEES.fullCondition ? 2 : 1));
  if (perception >= SEES.wealth) out.push(wealth(getBalance(db, targetId), name));
  if (perception >= SEES.gear) out.push(gear(db, targetId, name));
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
export const noticeLine = (targetName: string, lookerName: string): string => `*${targetName} notices ${lookerName} watching.*`;

const lastNotice = new WeakMap<Db, Map<string, number>>();

/** Whether this pair may post a notice now (and if so, counts it): at most one an hour, in memory. */
export function shouldPostNotice(db: Db, lookerId: string, targetId: string, now: number): boolean {
  let seen = lastNotice.get(db);
  if (!seen) lastNotice.set(db, (seen = new Map()));
  const key = `${lookerId}:${targetId}`;
  const last = seen.get(key);
  if (last !== undefined && now - last < NOTICE_EVERY_MS) return false;
  seen.set(key, now);
  return true;
}

/** Autocomplete: the other active characters in the looker's place whose names hold `typed`, by name. */
export function charactersHere(db: Db, lookerId: string, typed: string): { name: string; value: string }[] {
  const here = getPlayer(db, lookerId);
  if (!here || here.state !== 'active' || !here.current_location_id) return [];
  const t = typed.trim().toLowerCase();
  const rows = db.prepare(
    "SELECT user_id, character_name FROM players WHERE state = 'active' AND current_location_id = ? AND user_id != ? ORDER BY character_name COLLATE NOCASE",
  ).all(here.current_location_id, lookerId) as { user_id: string; character_name: string }[];
  return rows.filter((r) => r.character_name.toLowerCase().includes(t)).slice(0, 25)
    .map((r) => ({ name: r.character_name.slice(0, 100), value: r.user_id }));
}

/** Whom `who` means: a chosen user id, or the name of a character in the looker's place (any case). */
export function findTarget(db: Db, lookerId: string, who: string): string | null {
  const w = who.trim();
  if (getPlayer(db, w)?.state === 'active') return w;
  const match = charactersHere(db, lookerId, '').find((c) => c.name.toLowerCase() === w.toLowerCase());
  return match?.value ?? null;
}
