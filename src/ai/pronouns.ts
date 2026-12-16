/**
 * Pronouns nobody gave (2026-12-16): models fall back on "she" or "he" for a
 * character whose player never said, as the narrator did for Kestrel. The
 * narrators are told not to; this is the free check behind the rule. English
 * only: other languages' pronouns aren't these words, so the rule alone holds.
 */
export type PronounFamily = 'she' | 'he';

const WORDS: Record<PronounFamily, readonly string[]> = {
  she: ['she', 'her', 'hers', 'herself'],
  he: ['he', 'him', 'his', 'himself'],
};
const FAMILY = new Map<string, PronounFamily>(Object.entries(WORDS).flatMap(([f, ws]) => ws.map((w) => [w, f as PronounFamily])));
const PRONOUN = /\b(?:she|her|hers|herself|he|him|his|himself)\b/gi;

/** The narrators' rule, word for word in both prompts. */
export const PRONOUN_RULE = '- Never call a character he, she, him, her, his or hers unless their description gives those pronouns; otherwise use their name, or they/them.';

/** The he/she families in what a player wrote as their pronouns ("she/they" → she; "any" → both). */
export function pronounFamilies(pronouns: string | null | undefined): Set<PronounFamily> {
  const words = (pronouns ?? '').toLowerCase().match(/[a-z]+/g) ?? [];
  const out = new Set<PronounFamily>();
  for (const w of words) {
    if (w === 'any') { out.add('she'); out.add('he'); }
    const f = FAMILY.get(w);
    if (f) out.add(f);
  }
  return out;
}

/** The he/she families of the pronoun words in running text ("any" is just a word here). */
export function wordFamilies(text: string): Set<PronounFamily> {
  return new Set([...text.matchAll(PRONOUN)].map((m) => FAMILY.get(m[0].toLowerCase())!));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The text without these names, whole ones only (a creature called "She-Wolf" is no pronoun; a "T" is no part of "this"). */
function withoutNames(text: string, names: readonly string[]): string {
  return names.filter(Boolean).reduce((t, n) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, 'giu'), ' '), text);
}

/**
 * The first he/she word in a text that no character in the event was given,
 * or null. `allowedFrom` allows its exact words only — a word can't say whom it
 * means: the player's "her" for Vael must not let a reading call Kestrel "she"
 * (do-gate n4, 2026-12-16). `names` (written by the game) are neither read nor
 * allowing.
 */
export function pronounNotGiven(text: string, given: ReadonlySet<PronounFamily>, allowedFrom = '', names: readonly string[] = []): string | null {
  const said = new Set([...withoutNames(allowedFrom, names).matchAll(PRONOUN)].map((m) => m[0].toLowerCase()));
  for (const m of withoutNames(text, names).matchAll(PRONOUN)) {
    const w = m[0].toLowerCase();
    if (!given.has(FAMILY.get(w)!) && !said.has(w)) return w;
  }
  return null;
}
