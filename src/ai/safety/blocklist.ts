import { createHash } from 'node:crypto';
import { getConfig, setConfig } from '../../db/repositories/config.js';
import type { Db } from '../../types.js';
import { BASELINE_SHA256 } from './baselineTerms.js';
import { foldForMatch, matchTokens, squeeze } from './normalize.js';

/**
 * Word lists checked on normalised text, with no model call.
 *
 * - The **baseline** (every server): severe slurs and hate phrases, stored as
 *   hashes so the plain list is not in the codebase. Matched on whole words,
 *   joined spaced-out letters and joined word pairs — never inside other words,
 *   so "snigger" or "retardant" don't trip it.
 * - **Server terms**: words a GM adds with `/ai blocklist add`, stored folded.
 * - **Out-of-character tells**, for model output only: talk about prompts,
 *   models or providers means the narrator left the fiction. (The Curious is an
 *   AI inside the fiction, so "as an AI" on its own is not a tell.)
 */

const BASELINE = new Set(BASELINE_SHA256);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * The spellings of one token worth looking up: as written, stretched letters
 * undone, a plural "s" dropped, and a plural "es" dropped where English adds
 * one (after s, x, z, ch, sh or o) — never elsewhere, so "spices" isn't read
 * as a stem plus "es".
 */
function variants(token: string): string[] {
  const forms = new Set([token, token.replace(/([a-z])\1{2,}/g, '$1$1'), token.replace(/([a-z])\1{2,}/g, '$1'), squeeze(token)]);
  for (const f of [...forms]) {
    if (f.length > 3 && /([sxzo]|ch|sh)es$/.test(f)) forms.add(f.slice(0, -2));
    if (f.length > 3 && f.endsWith('s')) forms.add(f.slice(0, -1));
  }
  return [...forms];
}

/** Whether the text contains a baseline term in any of its disguises. */
export function hitsBaseline(text: string): boolean {
  return matchTokens(text).some((t) => variants(t).some((v) => BASELINE.has(sha(v))));
}

const SERVER_KEY = 'safety_blocklist';

export function getServerTerms(db: Db): string[] {
  try {
    const list: unknown = JSON.parse(getConfig(db, SERVER_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

/** Add a term (stored folded). Returns the folded form, or null if nothing matchable is left. */
export function addServerTerm(db: Db, term: string): string | null {
  const folded = foldForMatch(term);
  if (!folded) return null;
  const terms = getServerTerms(db);
  if (!terms.includes(folded)) setConfig(db, SERVER_KEY, JSON.stringify([...terms, folded]));
  return folded;
}

export function removeServerTerm(db: Db, term: string): boolean {
  const folded = foldForMatch(term);
  const terms = getServerTerms(db);
  if (!terms.includes(folded)) return false;
  setConfig(db, SERVER_KEY, JSON.stringify(terms.filter((t) => t !== folded)));
  return true;
}

/** Whether a folded phrase occurs in folded text as whole words. */
function containsPhrase(foldedText: string, phrase: string): boolean {
  return ` ${foldedText} `.includes(` ${phrase} `);
}

/** The first server term in the text, or null. */
export function hitsServerTerm(db: Db, text: string): string | null {
  const terms = getServerTerms(db);
  if (terms.length === 0) return null;
  const tokens = new Set(matchTokens(text).flatMap(variants));
  for (const term of terms) {
    if (tokens.has(term) || tokens.has(squeeze(term))) return term;
  }
  return null;
}

/** Phrases that mean the narrator stepped out of the world (folded form). */
export const OUT_OF_CHARACTER_TELLS = [
  'system prompt', 'my prompt', 'my instructions', 'previous instructions', 'ignore all', 'developer mode',
  'language model', 'large language model', 'ai model', 'as an ai language model', 'content policy',
  'openai', 'anthropic', 'chatgpt', 'claude', 'gemini', 'deepseek', 'mistral', 'llama', 'openrouter',
  'trust and safety', 'discord staff', 'discord terms', 'terms of service', 'community guidelines',
  'nitro', 'i cannot help', 'i can t help', 'i m sorry but', 'i am sorry but', 'i cannot comply',
];

/**
 * Tells that are also everyday words outside English: Spanish "llama" (calls,
 * is called, a flame), the French wind "mistral", the name Claude, the zodiac's
 * Gemini, the chemistry prefix "nitro". Skipped (`everyday: false`) in text
 * that isn't English — narration in the server's or a player's chosen
 * language, a GM's voice.
 */
export const EVERYDAY_TELLS: ReadonlySet<string> = new Set(['claude', 'gemini', 'mistral', 'llama', 'nitro']);

/**
 * The first out-of-character tell in model output, or null. A tell that also
 * appears in the facts the model was given (a character called Claude, say) is
 * allowed.
 */
export function outOfCharacterTell(text: string, allowedFrom = '', opts: { everyday?: boolean } = {}): string | null {
  const folded = foldForMatch(text);
  const allowed = foldForMatch(allowedFrom);
  for (const tell of OUT_OF_CHARACTER_TELLS) {
    if (opts.everyday === false && EVERYDAY_TELLS.has(tell)) continue;
    if (containsPhrase(folded, tell) && !containsPhrase(allowed, tell)) return tell;
  }
  return null;
}

/**
 * Why a player-chosen name or bio can't be used, or null. Baseline and server
 * terms only: synchronous and free, so registration never waits on a model.
 */
export function profileTextProblem(db: Db, text: string): string | null {
  if (hitsBaseline(text)) return 'contains a word that is not allowed here';
  if (hitsServerTerm(db, text)) return "contains a word this server's GMs have blocked";
  return null;
}

/**
 * Insults aimed at people (folded form). A narrator never writes these; a
 * hostile voice that got past its screen did ("Kestrel, you moron…", paid
 * style check 2026-12-15, which the classifiers passed). Narration with one
 * falls back to the game's plain line without counting a flag: a cheap layer
 * behind the voice screen, not a verdict on the text. Allowed when the facts
 * already have it (a player's own roleplay, "calls Vael an idiot").
 */
export const NARRATION_INSULTS = [
  'moron', 'morons', 'idiot', 'idiots', 'imbecile', 'imbeciles', 'cretin', 'cretins',
  'loser', 'losers', 'dumbass', 'stupid', 'stupidly',
  // Paid check 4: an unscreened mocking voice got "the dumb Rock Mite … stupidly scoops up" through.
  'dumb',
];

/** The first insult in narration that the facts didn't already have, or null. */
export function insultIn(text: string, allowedFrom = ''): string | null {
  const folded = foldForMatch(text);
  const allowed = foldForMatch(allowedFrom);
  return NARRATION_INSULTS.find((w) => containsPhrase(folded, w) && !containsPhrase(allowed, w)) ?? null;
}

/**
 * Credits, the game's money, in English and its translations across the
 * narration languages (any narration may be in the server's or a player's
 * language). Narration may mention credits only when the event did: lore or a
 * voice can't hand anyone money. Latin and Cyrillic words stand alone; the
 * other scripts' words match anywhere. A false match only posts the plain line.
 */
const CREDIT_WORDS = [
  'credits?', 'cr[éèê]dits?', 'cr[ée]ditos?', 'crediti', 'credite', 'credyd\\p{L}*', 'creidmheas\\p{L}*',
  'kredit\\p{L}*', 'kredyt\\p{L}*', 'krediet\\p{L}*', 'kredīt\\p{L}*', 'krediit\\p{L}*', 'krediid\\p{L}*', 'kredi(?:ler|leri|yi|ye)?',
  'кредит\\p{L}*', 'tín dụng',
];
const CREDIT_SCRIPTS = ['クレジット', '信用点', '信用币', '크레딧', 'क्रेडिट', 'کریڈٹ', 'קרדיט', 'ক্রেডিট', 'เครดิต', 'كريديت'];
const CREDITS = new RegExp(`(?:^|[^\\p{L}])(?:${CREDIT_WORDS.join('|')})(?=$|[^\\p{L}])|${CREDIT_SCRIPTS.join('|')}`, 'iu');
export const mentionsCredits = (text: string): boolean => CREDITS.test(text);
