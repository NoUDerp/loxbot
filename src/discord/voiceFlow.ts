import { recordAudit } from '../db/repositories/aiAudit.js';
import type { Db } from '../types.js';
import { alertMods } from '../ai/safety/alerts.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';
import {
  clearVoice, getCreativity, getServerLanguage, getVoice, getVoiceMeta, languageFrom, normalizeVoice, parseLanguageChoice, screenVoice,
  setCreativity, setServerLanguage, setVoice, takeVoiceScreen, voiceBlockedReason, voiceTextProblem, VOICE_SCREENS_PER_DAY, type Creativity,
} from '../ai/style.js';

/**
 * `/ai voice` and `/ai style` for GMs. Replies are private (the router's
 * ephemeral deferral). Every change goes to the mod-feed, naming the GM, and so
 * does a refusal for content (a blocked word, the safety check); the mod-feed
 * never quotes a voice, nor a classifier's words about one (they can quote it).
 * Every voice save, refusal and clear goes to the audit trail.
 */

const WHAT_A_VOICE_IS =
  'A voice describes how the narrator speaks — tone, mood, words, rhythm, humour, its attitude to the characters. It can\'t ask for content the rules forbid, insult the players, change the rules, or decide what happens.';

export interface SaveVoiceDeps {
  db: Db;
  gmId: string;
  now: number;
  text: string;
  /** Null when the AI isn't available (no key, budget spent, paused). */
  classifiers: SafetyClassifier[] | null;
}

export async function saveVoice(d: SaveVoiceDeps): Promise<string> {
  const { db, gmId, now } = d;
  const text = normalizeVoice(d.text);
  const problem = voiceTextProblem(db, text);
  if (problem) {
    // A blocked word is never written to the audit trail's reasons (the GM's reply names a server term; the log keeps the text).
    recordAudit(db, { at: now, kind: 'voice', userId: gmId, input: text, output: null, verdict: { reasons: [problem.flagged ? 'blocklist' : problem.reason] }, outcome: 'blocked' });
    if (problem.flagged) await alertMods(db, `🛡️ A narrator voice set by <@${gmId}> was refused: it contains a blocked word. It was not saved.`);
    return `Not saved. ${problem.reason}`;
  }
  if (!d.classifiers?.length) return "The AI isn't available right now, so the voice can't be checked or saved. Try again later.";
  if (!takeVoiceScreen(db, now)) {
    return `A voice can be checked ${VOICE_SCREENS_PER_DAY} times a day on this server, and today's checks are used up. Try again after 00:00 UTC.`;
  }
  const screen = await screenVoice(text, d.classifiers);
  if (!screen.ok) {
    recordAudit(db, {
      at: now, kind: 'voice', userId: gmId, input: text, output: null,
      verdict: { reasons: [screen.flagged ? 'classifier: unsafe' : 'classifier unavailable', ...screen.categories.map((c) => `unsafe: ${c}`)] },
      outcome: 'blocked',
    });
    if (!screen.flagged) return "Not saved: the safety check couldn't run just now. Try again in a few minutes.";
    const cats = screen.categories.join('; ') || 'unsafe';
    await alertMods(db, `🛡️ A narrator voice set by <@${gmId}> was refused by the safety check. It was not saved. (\`/ai audit\` has the details.)`);
    return `Not saved: it failed the safety check (${cats}). ${WHAT_A_VOICE_IS}`;
  }
  setVoice(db, text, gmId, now);
  recordAudit(db, { at: now, kind: 'voice', userId: gmId, input: text, output: null, verdict: { reasons: [] }, outcome: 'saved' });
  await alertMods(db, `🎙️ <@${gmId}> set a new narrator voice (${text.length} characters).`);
  return `Saved. The narrator now speaks in this manner:\n> ${text}`;
}

export async function clearServerVoice(db: Db, gmId: string, now: number): Promise<string> {
  if (!getVoice(db)) return 'No voice is set: the narrator already uses its built-in voice.';
  clearVoice(db);
  recordAudit(db, { at: now, kind: 'voice', userId: gmId, input: null, output: null, verdict: { reasons: [] }, outcome: 'cleared' });
  await alertMods(db, `🎙️ <@${gmId}> cleared the narrator voice (back to the built-in one).`);
  return 'Voice cleared. The narrator is back to its built-in voice: benevolent and endlessly curious.';
}

/** The voice in one line, for `/ai status`, `/ai style` and `/ai voice show`. */
export function voiceStatus(db: Db): string {
  const voice = getVoice(db);
  if (!voice) return 'Voice: built-in (benevolent and endlessly curious). `/ai voice set` changes it.';
  const meta = getVoiceMeta(db);
  const saved = meta ? `, set by <@${meta.by}> <t:${Math.floor(meta.at / 1000)}:R>` : '';
  const blocked = voiceBlockedReason(db);
  return `Voice: custom (${voice.length} characters${saved}).${blocked ? ` ⚠️ Not in use: ${blocked}. Set a new one.` : ''}`;
}

export function showVoice(db: Db): string {
  const voice = getVoice(db);
  return voice ? `${voiceStatus(db)}\n> ${voice}` : voiceStatus(db);
}

/** Creativity and the server's narration language in one line. */
export function styleStatus(db: Db): string {
  return `Creativity: ${getCreativity(db)}. Language: ${getServerLanguage(db) ?? 'English'} (a player's own choice in /character wins for their lines).`;
}

/** The refusal for a language not on the list (what a GM or player typed, quoted back to them only). */
export const unknownLanguage = (typed: string): string =>
  `"${typed.trim().slice(0, 40)}" isn't a language the narrator can use. Start typing and pick one from the list (for example Spanish, Japanese or German).`;

/** `/ai style`: change what was given (telling the mod-feed), then show everything. An unknown language changes nothing. */
export async function updateStyle(db: Db, gmId: string, change: { creativity?: Creativity | null; language?: string | null }): Promise<string> {
  const language = typeof change.language === 'string' ? parseLanguageChoice(change.language) : undefined;
  if (language === null) return unknownLanguage(change.language!);
  const changed: string[] = [];
  if (change.creativity && change.creativity !== getCreativity(db)) {
    setCreativity(db, change.creativity);
    changed.push(`creativity ${change.creativity}`);
  }
  if (language && (languageFrom(language) ?? null) !== getServerLanguage(db)) {
    setServerLanguage(db, language);
    changed.push(`language ${language}`);
  }
  if (changed.length) await alertMods(db, `🎙️ <@${gmId}> changed the narrator style: ${changed.join(', ')}.`);
  return [changed.length ? 'Updated.' : null, styleStatus(db), voiceStatus(db)].filter(Boolean).join('\n');
}
