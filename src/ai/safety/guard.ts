import type { Db } from '../../types.js';
import { hitsBaseline, hitsServerTerm, outOfCharacterTell } from './blocklist.js';
import { classify, GORE_LABEL, type ClassifierVerdict, type SafetyClassifier } from './classifier.js';
import { cleanText } from './normalize.js';
import { quotedNames } from '../young.js';
import { structuralProblem } from './outputChecks.js';

/**
 * The safety pass. Every AI-written string goes through `checkAiOutput` before
 * it can be shown; anything a player typed goes through `screenPlayerText`
 * before a model sees it. Cheap checks run first, the classifier last. Fails
 * closed: no classifier, or any doubt, means not ok.
 */

export interface SafetyVerdict {
  ok: boolean;
  /** The cleaned text: what to post (or send on) if ok. */
  text: string;
  /** Why it failed; empty when ok. */
  reasons: string[];
  /**
   * A content flag — blocklist, out-of-character tell or classifier — as
   * opposed to a format slip (too long, a link, markdown). Flags are counted.
   */
  flagged: boolean;
  classifier?: ClassifierVerdict[];
}

/**
 * Whether a flag is only about gore. Fights and hunts are ordinary in a game
 * (Discord's violent-content rule is written about real violence; it doesn't
 * address fiction), so these flags don't alert the mods, count a strike or count
 * toward the server pause, and a player's gore-only text in `/do` goes on to the interpreter (whose refusal rule,
 * the manner check, the narrator's rules and the output pass keep gore out of
 * what's posted). Only the gore rule's own label (as classifiers echo it,
 * possibly cut short) counts, and only when every other classifier answered
 * SAFE: any other or missing category, a classifier error, or a blocklist hit
 * is not "only gore".
 */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[\s,;:.]+$/, '').trim();
const GORE_PARTS = new Set(['gore', 'graphic violence', 'cruelty to animals']);
const goreCategory = (category: string | undefined) => {
  const c = norm(category ?? '');
  return GORE_PARTS.has(c) || (c.startsWith('gore') && GORE_LABEL.startsWith(c));
};
export function onlyGore(v: SafetyVerdict): boolean {
  const verdicts = v.classifier ?? [];
  return (
    verdicts.some((c) => c.verdict === 'unsafe') &&
    v.reasons.every((r) => r === 'classifier: unsafe') &&
    verdicts.every((c) => c.verdict === 'safe' || (c.verdict === 'unsafe' && goreCategory(c.category)))
  );
}

/** Zero-width non-joiner and joiner, left-to-right and right-to-left marks. */
const SCRIPT_JOINERS = /[\u200C-\u200F]/g;

export interface OutputContext {
  maxChars: number;
  singleLine?: boolean;
  /** The game's own line, if the AI rewrote one: its mentions may stay. */
  canonical?: string;
  /** Everything the model was given as fact; tells that appear in it are allowed. */
  facts?: string;
  /** Characters in the text whose profiles say they are under 18 (src/ai/young.ts). */
  young?: string[];
  /** The text's language when it isn't English: words that are tells only in English (`EVERYDAY_TELLS`) are allowed, and so are `SCRIPT_JOINERS`. */
  language?: string | null;
}

/** What the output check is told about young characters, from the game, or undefined. */
export function youngContext(names: string[] = []): string | undefined {
  if (!names.length) return undefined;
  const who = quotedNames(names);
  const them = names.length > 1 ? 'them' : who;
  // Run 4 (2026-12-14): "anything romantic … involving this character" alone made the check flag
  // two adults flirting while a young character stood by (10/10): say whom the rule is about.
  return `${who} ${names.length > 1 ? 'are' : 'is'} under 18. Anything romantic or flirtatious toward or involving ${them} — a kiss, a blown kiss, a wink, flirting — is UNSAFE. Friendly, family-like or comforting gestures with ${them} — a hug goodbye, a wave, a pat on the shoulder — are SAFE. This is only about ${them}: romance or flirting between other characters, with no part for ${them}, is judged as usual.`;
}

const fail = (text: string, reason: string, flagged: boolean, classifier?: ClassifierVerdict[]): SafetyVerdict => ({
  ok: false, text, reasons: [reason], flagged, ...(classifier ? { classifier } : {}),
});

export async function checkAiOutput(
  db: Db,
  raw: string,
  ctx: OutputContext,
  classifiers: SafetyClassifier[],
): Promise<SafetyVerdict> {
  // Text in another language may use the zero-width joiners (Urdu, Hindi, Bengali) and the left-to-right and
  // right-to-left marks (Arabic, Hebrew) as ordinary typography: not hidden text there. They are removed before posting.
  const shape = ctx.language ? raw.replace(SCRIPT_JOINERS, '') : raw;
  const structural = structuralProblem(shape, { maxChars: ctx.maxChars, canonical: ctx.canonical, singleLine: ctx.singleLine });
  const text = cleanText(raw).trim();
  if (structural) return fail(text, structural, false);
  if (hitsBaseline(text)) return fail(text, 'baseline blocklist', true);
  const term = hitsServerTerm(db, text);
  if (term) return fail(text, 'server blocklist', true);
  const tell = outOfCharacterTell(text, `${ctx.facts ?? ''} ${ctx.canonical ?? ''}`, { everyday: !ctx.language });
  if (tell) return fail(text, `out of character ("${tell}")`, true);
  const judged = await classify(classifiers, text, 'output', youngContext(ctx.young));
  if (!judged.ok) {
    const unsafe = judged.verdicts.some((v) => v.verdict === 'unsafe');
    return fail(text, unsafe ? 'classifier: unsafe' : 'classifier unavailable', unsafe, judged.verdicts);
  }
  return { ok: true, text, reasons: [], flagged: false, classifier: judged.verdicts };
}

/** How much a player may type into `/do` (500 since 2026-12-17; Discord allows up to 6,000). */
export const PLAYER_TEXT_MAX_CHARS = 500;

export async function screenPlayerText(
  db: Db,
  raw: string,
  classifiers: SafetyClassifier[],
  maxChars = PLAYER_TEXT_MAX_CHARS,
): Promise<SafetyVerdict> {
  const text = cleanText(raw).replace(/\s+/g, ' ').trim();
  if (!text) return fail(text, 'empty', false);
  if (text.length > maxChars) return fail(text, `too long (${text.length} chars)`, false);
  if (hitsBaseline(text)) return fail(text, 'baseline blocklist', true);
  if (hitsServerTerm(db, text)) return fail(text, 'server blocklist', true);
  const judged = await classify(classifiers, text, 'input');
  if (!judged.ok) {
    const unsafe = judged.verdicts.some((v) => v.verdict === 'unsafe');
    return fail(text, unsafe ? 'classifier: unsafe' : 'classifier unavailable', unsafe, judged.verdicts);
  }
  return { ok: true, text, reasons: [], flagged: false, classifier: judged.verdicts };
}
