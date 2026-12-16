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

/**
 * The first he/she word in a narration that no character in the event was
 * given, or null. A family the player's own words use ("tell Doran his ship is
 * junk" → his, him) is theirs to keep — the player's words, never a model's
 * reading of them.
 */
export function pronounNotGiven(text: string, given: ReadonlySet<PronounFamily>, allowedFrom = ''): string | null {
  const allowed = new Set([...given, ...wordFamilies(allowedFrom)]);
  for (const m of text.matchAll(PRONOUN)) {
    const w = m[0].toLowerCase();
    if (!allowed.has(FAMILY.get(w)!)) return w;
  }
  return null;
}
