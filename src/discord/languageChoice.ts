import { getPlayerNarrationLanguage, setPlayerNarrationLanguage } from '../db/repositories/players.js';
import { LANGUAGES, narrationLanguage, parseLanguageChoice } from '../ai/style.js';
import type { Db } from '../types.js';
import { unknownLanguage } from './voiceFlow.js';

/**
 * The narration language as GMs and players pick it: autocomplete over the
 * fixed list, and a player's own choice (`/character language`), which wins
 * over the server's for lines about them. Players may choose on any server.
 */

/** The autocomplete value for "follow the server's language". */
export const SERVER_DEFAULT = 'default';
const DEFAULT_CHOICE = { name: 'Server default (follow the server)', value: SERVER_DEFAULT };

/** Up to 25 autocomplete choices for what was typed: names starting with it first, then names containing it. */
export function languageChoices(typed: string, opts: { withDefault?: boolean } = {}): { name: string; value: string }[] {
  const t = typed.trim().toLowerCase();
  const starts = LANGUAGES.filter((l) => l.toLowerCase().startsWith(t));
  const contains = LANGUAGES.filter((l) => !l.toLowerCase().startsWith(t) && l.toLowerCase().includes(t));
  const defaults = opts.withDefault && DEFAULT_CHOICE.name.toLowerCase().includes(t) ? [DEFAULT_CHOICE] : [];
  return [...defaults, ...[...starts, ...contains].map((l) => ({ name: l, value: l }))].slice(0, 25);
}

/** The language a player's own lines are narrated in, and whose choice it is. */
export function ownLanguageNote(db: Db, userId: string): string {
  const own = parseLanguageChoice(getPlayerNarrationLanguage(db, userId) ?? '');
  return own
    ? `Your narration language: ${own} (your choice).`
    : `Your narration language: ${narrationLanguage(db, userId) ?? 'English'} (this server's).`;
}

/** `/character language`: set the player's own language, or follow the server's. A language not on the list changes nothing. */
export function chooseOwnLanguage(db: Db, userId: string, typed: string): { ok: boolean; note: string } {
  const t = typed.trim().toLowerCase();
  // The value from the list, or its label typed out.
  if (t === SERVER_DEFAULT || t === 'server default' || t === DEFAULT_CHOICE.name.toLowerCase()) {
    setPlayerNarrationLanguage(db, userId, null);
    return { ok: true, note: ownLanguageNote(db, userId) };
  }
  const language = parseLanguageChoice(typed);
  if (!language) return { ok: false, note: unknownLanguage(typed) };
  setPlayerNarrationLanguage(db, userId, language);
  return { ok: true, note: ownLanguageNote(db, userId) };
}

