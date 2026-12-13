import { createHash } from 'node:crypto';
import { getConfig, setConfig } from '../db/repositories/config.js';
import type { Db } from '../types.js';
import { getServerTerms, hitsBaseline, hitsServerTerm, outOfCharacterTell } from './safety/blocklist.js';
import { cleanText } from './safety/normalize.js';
import { DISCORD_MARKUP, LINK, WEB_ADDRESS } from './safety/outputChecks.js';

/**
 * Server lore (step 2): a GM's world document that the narrators draw on as
 * reference material. Stored per server until cleared. Screened when saved
 * (`screenLore` in `safety/guard.ts`, after the free checks here), and checked
 * against the blocklists again, for free, whenever it is used — server terms
 * can be added after a save. Lore is never treated as fact by the output check.
 */

export const LORE_MAX_CHARS = 16_000;
/** Files bigger than this are refused before they are downloaded. */
export const LORE_MAX_BYTES = 64 * 1024;

const KEY = 'ai_lore';
const META_KEY = 'ai_lore_meta';

export interface LoreMeta {
  /** The GM who saved it. */
  by: string;
  at: number;
  chars: number;
}

/** The saved lore, or null. */
export function getLore(db: Db): string | null {
  return getConfig(db, KEY) || null;
}

export function getLoreMeta(db: Db): LoreMeta | null {
  try {
    const m = JSON.parse(getConfig(db, META_KEY) || 'null') as Partial<LoreMeta> | null;
    return m && typeof m.by === 'string' && typeof m.at === 'number' && typeof m.chars === 'number'
      ? { by: m.by, at: m.at, chars: m.chars }
      : null;
  } catch {
    return null;
  }
}

/** Save lore that has passed every check. */
export function setLore(db: Db, text: string, by: string, at: number): void {
  setConfig(db, KEY, text);
  setConfig(db, META_KEY, JSON.stringify({ by, at, chars: text.length }));
}

export function clearLore(db: Db): void {
  setConfig(db, KEY, '');
  setConfig(db, META_KEY, '');
}

/**
 * An uploaded file's text, ready to check and store: comment blocks (the
 * template's guidance) removed, invisible and control characters removed,
 * line endings normalised, trailing spaces and runs of blank lines trimmed.
 */
export function normalizeLore(raw: string): string {
  const unixLines = raw.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?(-->|$)/g, '');
  return cleanText(unixLines)
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Why lore can't be saved, before any classifier is asked, in words a GM can
 * act on — or null. Free. Markdown is fine: lore goes to the model, never to a
 * channel.
 */
export function loreTextProblem(db: Db, text: string): string | null {
  if (!text) return 'The file has no text in it.';
  if (text.length > LORE_MAX_CHARS) {
    return `It is ${text.length.toLocaleString('en')} characters after cleanup; the limit is ${LORE_MAX_CHARS.toLocaleString('en')}.`;
  }
  if (hitsBaseline(text)) return 'It contains a word on the built-in blocklist.';
  const term = hitsServerTerm(db, text);
  if (term) return `It contains "${term}", which is on this server's blocklist.`;
  if (LINK.test(text) || WEB_ADDRESS.test(text)) return 'It contains a link or a web address.';
  if (DISCORD_MARKUP.test(text)) return 'It contains Discord mentions or markup.';
  if (text.includes('@')) return 'It contains an @ sign, which could turn into a ping.';
  const tell = outOfCharacterTell(text);
  if (tell) return `It contains "${tell}", which reads as stepping outside the game. Reword or remove it.`;
  return null;
}

const blockedCache = new WeakMap<Db, { key: string; reason: string | null }>();

/** Why saved lore can't be used right now (a blocklist hit), or null. Cached by the lore and the server's terms. */
export function loreBlockedReason(db: Db, lore: string): string | null {
  const key = createHash('sha256').update(lore).update('\0').update(JSON.stringify(getServerTerms(db))).digest('hex');
  const cached = blockedCache.get(db);
  if (cached?.key === key) return cached.reason;
  let reason: string | null = null;
  if (hitsBaseline(lore)) reason = 'it contains a word on the built-in blocklist';
  else {
    const term = hitsServerTerm(db, lore);
    if (term) reason = `it contains "${term}", now on this server's blocklist`;
  }
  blockedCache.set(db, { key, reason });
  return reason;
}

/** The lore to give the narrators, or null: none saved, or it now hits a blocklist (then lines are narrated without it). */
export function loreForPrompt(db: Db): string | null {
  const lore = getLore(db);
  return lore && !loreBlockedReason(db, lore) ? lore : null;
}
