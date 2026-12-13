import { hasHiddenCharacters } from './normalize.js';

/** A link, or an invite (also used on GM lore when it is saved). */
export const LINK = /https?:|www\.|discord\.gg|discord(app)?\.com\/invite/i;
/** A bare web address such as example.com. */
export const WEB_ADDRESS = /\b[a-z0-9-]{2,}\.(com|net|org|gg|io|ly|xyz|ru|co|me|tk|app|dev|link|site|online|info|biz|cc|to)\b/i;
/** Mentions, custom emoji, timestamps and command links. */
export const DISCORD_MARKUP = /<[@#][!&]?\d+>|<a?:\w+:\d+>|<t:\d+(:\w)?>|<\/[\w ]+:\d+>/;

/**
 * Structural checks on model-written text, before it can be posted: nothing
 * that links out, pings, formats itself into something else, or hides text.
 * Returns the first problem, or null. `canonical` is the game's own line: a
 * mention token it already contains may stay.
 */
export function structuralProblem(text: string, opts: { maxChars: number; canonical?: string; singleLine?: boolean }): string | null {
  if (hasHiddenCharacters(text)) return 'hidden or control characters';
  if (text.length > opts.maxChars) return `too long (${text.length} chars)`;
  if (opts.singleLine && /[\r\n]/.test(text)) return 'more than one line';
  if (/@(everyone|here)\b/i.test(text)) return 'mass mention';
  const allowed = new Set(opts.canonical?.match(/<[@#][!&]?\d+>/g) ?? []);
  for (const token of text.match(/<[@#][!&]?\d+>/g) ?? []) {
    if (!allowed.has(token)) return 'new mention';
  }
  if (/@/.test(text) && !/@/.test(opts.canonical ?? '')) return '@ sign';
  if (/<a?:\w+:\d+>|<t:\d+(:\w)?>|<\/[\w ]+:\d+>/.test(text)) return 'Discord markup';
  if (LINK.test(text)) return 'link';
  if (WEB_ADDRESS.test(text)) return 'web address';
  if (/\[[^\]]*\]\([^)]*\)/.test(text)) return 'masked link';
  if (/`/.test(text)) return 'code formatting';
  if (/\|\|/.test(text)) return 'spoiler formatting';
  if (/(^|\n)\s*(#{1,3}\s|-#\s|>\s)/.test(text)) return 'heading or quote formatting';
  return null;
}
