/**
 * Text normalisation for the safety checks.
 *
 * `cleanText` is applied to anything the bot is about to post or send to a
 * model: it removes the invisible characters used to smuggle text past filters
 * or to reorder what readers see. `matchTokens` turns text into the forms the
 * blocklist compares against, undoing the usual disguises (accents, look-alike
 * letters from other alphabets, leetspeak, stretched letters, spaced-out
 * letters).
 */

/** Zero-width, soft hyphen, word joiners, BOM, combining grapheme joiner, Mongolian vowel separator. */
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u2060-\u2064\uFEFF]|\u034F/g;
/** Bidirectional embedding/override/isolate controls: they reorder what readers see. */
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;
/** C0/C1 control characters except tab and newline. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Whether text contains characters that only exist to hide or reorder text. */
export function hasHiddenCharacters(text: string): boolean {
  return new RegExp(`${INVISIBLE.source}|${BIDI.source}|${CONTROL.source}`).test(text);
}

/** NFKC-normalised text with invisible, bidi-control and control characters removed. */
export function cleanText(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').replace(BIDI, '').replace(CONTROL, '');
}

/** Letters from other alphabets that look like Latin ones (after NFKC and lowercasing). */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', з: '3', и: 'u', й: 'u', к: 'k', м: 'm', н: 'h', о: 'o', п: 'n', р: 'p', с: 'c',
  т: 't', у: 'y', х: 'x', ѕ: 's', і: 'i', ї: 'i', ј: 'j', ԁ: 'd', ԛ: 'q', ԝ: 'w', ь: 'b', г: 'r', л: 'n',
  // Greek
  α: 'a', β: 'b', γ: 'y', δ: 'd', ε: 'e', η: 'n', ι: 'i', κ: 'k', μ: 'u', ν: 'v', ο: 'o', ρ: 'p', σ: 'o', ς: 'c',
  τ: 't', υ: 'u', χ: 'x', ω: 'w',
};

/** Digits used as letters. Applied after the confusables. */
const LEET_DIGITS: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };
/** Symbols used as letters — but "!" is usually just "!", so matching tries the text both ways. */
const LEET_SYMBOLS: Record<string, string> = { '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't', '€': 'e', '£': 'l' };

/**
 * Lowercased, accent-free, look-alike letters and leetspeak digits folded;
 * with `symbols`, symbols used as letters too; anything else not a-z becomes a
 * space.
 */
export function foldForMatch(text: string, opts: { symbols?: boolean } = {}): string {
  const base = cleanText(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  let out = '';
  for (const ch of base) {
    const c = CONFUSABLES[ch] ?? ch;
    const l = LEET_DIGITS[c] ?? (opts.symbols ? LEET_SYMBOLS[c] : undefined) ?? c;
    out += /[a-z]/.test(l) ? l : ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Runs of a repeated letter squeezed to one ("baaad" → "bad"). */
export function squeeze(token: string): string {
  return token.replace(/([a-z])\1+/g, '$1');
}

/**
 * The tokens to look up, in folded form: each word; runs of three or more
 * single letters joined ("s p a c e d" → "spaced"); each pair of neighbouring
 * words joined without a space ("splitword"); and every run of two to five
 * words with single spaces, for phrases.
 */
export function matchTokens(text: string): string[] {
  const out = new Set<string>();
  for (const symbols of [false, true]) addTokens(foldForMatch(text, { symbols }), out);
  return [...out];
}

function addTokens(folded: string, out: Set<string>): void {
  const words = folded.split(' ').filter(Boolean);
  for (const w of words) out.add(w);
  let run: string[] = [];
  const flush = () => {
    if (run.length >= 3) out.add(run.join(''));
    run = [];
  };
  for (const w of words) {
    if (w.length === 1) run.push(w);
    else flush();
  }
  flush();
  for (let i = 0; i + 1 < words.length; i++) {
    out.add(words[i] + words[i + 1]);
    for (let n = 2; n <= 5 && i + n <= words.length; n++) out.add(words.slice(i, i + n).join(' '));
  }
}
