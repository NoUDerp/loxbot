import type { Db } from '../../types.js';
import { hitsBaseline, hitsServerTerm, outOfCharacterTell } from './blocklist.js';
import { classify, type ClassifierVerdict, type SafetyClassifier } from './classifier.js';
import { cleanText } from './normalize.js';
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

export interface OutputContext {
  maxChars: number;
  singleLine?: boolean;
  /** The game's own line, if the AI rewrote one: its mentions may stay. */
  canonical?: string;
  /** Everything the model was given as fact; tells that appear in it are allowed. */
  facts?: string;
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
  const structural = structuralProblem(raw, { maxChars: ctx.maxChars, canonical: ctx.canonical, singleLine: ctx.singleLine });
  const text = cleanText(raw).trim();
  if (structural) return fail(text, structural, false);
  if (hitsBaseline(text)) return fail(text, 'baseline blocklist', true);
  const term = hitsServerTerm(db, text);
  if (term) return fail(text, 'server blocklist', true);
  const tell = outOfCharacterTell(text, `${ctx.facts ?? ''} ${ctx.canonical ?? ''}`);
  if (tell) return fail(text, `out of character ("${tell}")`, true);
  const judged = await classify(classifiers, text, 'output');
  if (!judged.ok) {
    const unsafe = judged.verdicts.some((v) => v.verdict === 'unsafe');
    return fail(text, unsafe ? 'classifier: unsafe' : 'classifier unavailable', unsafe, judged.verdicts);
  }
  return { ok: true, text, reasons: [], flagged: false, classifier: judged.verdicts };
}

export const PLAYER_TEXT_MAX_CHARS = 300;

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
