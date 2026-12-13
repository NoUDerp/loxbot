import { AttachmentBuilder } from 'discord.js';
import { recordAudit } from '../db/repositories/aiAudit.js';
import type { Db } from '../types.js';
import {
  clearLore, getLore, getLoreMeta, LORE_MAX_BYTES, LORE_MAX_CHARS, LORE_SCREENS_PER_DAY, loreBlockedReason, loreTextProblem, normalizeLore,
  screenLore, setLore, takeLoreScreen,
} from '../ai/lore.js';
import { LORE_TEMPLATE } from '../ai/loreTemplate.js';
import { alertMods } from '../ai/safety/alerts.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';

/**
 * `/ai lore` for GMs: save (checked, then screened), show, clear, template.
 * Replies are private (the router's ephemeral deferral). Saves, refusals and
 * clears go to the audit trail and the mod-feed; the mod-feed never quotes
 * the lore.
 */

/** One screened save per server per this long: each costs classifier calls from the bot-wide budget. */
export const LORE_SAVE_COOLDOWN_MS = 5 * 60_000;
const lastScreened = new WeakMap<Db, number>();

export interface LoreFile {
  name: string;
  size: number;
  contentType: string | null;
  url: string;
}

export interface SaveLoreDeps {
  db: Db;
  gmId: string;
  now: number;
  file: LoreFile;
  /** The file's text, or null if it couldn't be downloaded. Injected so tests never fetch. */
  fetchText: (url: string) => Promise<string | null>;
  /** Null when the AI isn't available (no key, budget spent, paused). */
  classifiers: SafetyClassifier[] | null;
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;
const TOO_BIG = (bytes: number) =>
  `That file is ${kb(bytes)}; a lore file can be up to ${kb(LORE_MAX_BYTES)} and ${LORE_MAX_CHARS.toLocaleString('en')} characters.`;
const WHAT_LORE_IS =
  'Lore is background facts for the narrator, told plainly: no graphic gore, sexual content, hate, real people or real-world politics, and no instructions to the AI.';

export async function saveLore(d: SaveLoreDeps): Promise<string> {
  const { db, gmId, now, file } = d;
  if (!/\.(md|txt)$/i.test(file.name) && !(file.contentType ?? '').startsWith('text/')) return 'Upload a `.md` or `.txt` file.';
  if (file.size > LORE_MAX_BYTES) return TOO_BIG(file.size);
  if (!d.classifiers?.length) return "The AI isn't available right now, so lore can't be checked or saved. Try again later.";
  const last = lastScreened.get(db);
  if (last !== undefined && now - last < LORE_SAVE_COOLDOWN_MS) {
    return `Lore was checked less than 5 minutes ago. Try again <t:${Math.ceil((last + LORE_SAVE_COOLDOWN_MS) / 1000)}:R>.`;
  }

  const raw = await d.fetchText(file.url);
  if (raw === null) return "Couldn't download that file. Try again.";
  if (Buffer.byteLength(raw) > LORE_MAX_BYTES) return TOO_BIG(Buffer.byteLength(raw));
  const text = normalizeLore(raw);

  const problem = loreTextProblem(db, text);
  if (problem) {
    if (problem.flagged) {
      recordAudit(db, { at: now, kind: 'lore', userId: gmId, input: text, output: null, verdict: { reasons: [problem.reason] }, outcome: 'blocked' });
      await alertMods(db, `🛡️ A lore upload by <@${gmId}> was refused: it contains a blocked word. It was not saved.`);
    }
    return `Not saved. ${problem.reason}`;
  }

  if (!takeLoreScreen(db, now)) return `Lore can be checked ${LORE_SCREENS_PER_DAY} times a day on this server, and today's checks are used up. Try again after 00:00 UTC.`;
  lastScreened.set(db, now);
  const screen = await screenLore(text, d.classifiers);
  if (!screen.ok) {
    const where = screen.chunk ? `section ${screen.chunk.index}, starting "${screen.chunk.startsWith}"` : '';
    const part = !screen.chunk ? 'Part of it'
      : screen.chunk.headings.length ? `Something under ${screen.chunk.headings.map((h) => `"${h}"`).join(', ')}`
        : `Something in the part starting "${screen.chunk.startsWith}"`;
    recordAudit(db, {
      at: now, kind: 'lore', userId: gmId, input: text, output: null,
      verdict: { reasons: [screen.reason ?? 'refused', ...screen.categories.map((c) => `unsafe: ${c}`), where].filter(Boolean) },
      outcome: 'blocked',
    });
    if (!screen.flagged) return "Not saved: the safety check couldn't run just now. Try again in a few minutes.";
    const cats = screen.categories.join('; ') || 'unsafe';
    await alertMods(db, `🛡️ A lore upload by <@${gmId}> was refused by the safety check (${cats}). It was not saved.`);
    return `Not saved. ${part} failed the safety check (${cats}). ${WHAT_LORE_IS} Edit that part and upload again.`;
  }

  setLore(db, text, gmId, now);
  recordAudit(db, { at: now, kind: 'lore', userId: gmId, input: text, output: null, verdict: { reasons: [] }, outcome: 'saved' });
  await alertMods(db, `📜 <@${gmId}> saved new server lore (${text.length.toLocaleString('en')} characters).`);
  return `Saved: ${text.length.toLocaleString('en')} characters. The Curious will draw on it when it narrates. \`/ai lore show\` sends it back.`;
}

export async function clearServerLore(db: Db, gmId: string, now: number): Promise<string> {
  if (!getLore(db)) return 'There is no lore to clear.';
  clearLore(db);
  recordAudit(db, { at: now, kind: 'lore', userId: gmId, input: null, output: null, verdict: { reasons: [] }, outcome: 'cleared' });
  await alertMods(db, `📜 <@${gmId}> cleared the server lore.`);
  return 'Lore cleared. Narration goes on without it.';
}

/** A one-line lore summary for `/ai status` and `/ai lore show`. */
export function loreStatus(db: Db): string {
  const lore = getLore(db);
  if (!lore) return 'Lore: none (`/ai lore template` gives a starter file).';
  const meta = getLoreMeta(db);
  const saved = meta ? `, saved by <@${meta.by}> <t:${Math.floor(meta.at / 1000)}:R>` : '';
  const blocked = loreBlockedReason(db, lore);
  return `Lore: ${lore.length.toLocaleString('en')} characters${saved}.${blocked ? ` ⚠️ Not in use: ${blocked}. Upload a new version.` : ''}`;
}

export interface FileReply {
  content: string;
  files?: AttachmentBuilder[];
  allowedMentions: { parse: [] };
}

export function showLoreReply(db: Db): FileReply {
  const lore = getLore(db);
  return {
    content: loreStatus(db),
    ...(lore ? { files: [new AttachmentBuilder(Buffer.from(lore, 'utf8'), { name: 'lore.md' })] } : {}),
    allowedMentions: { parse: [] },
  };
}

export function templateReply(): FileReply {
  return {
    content: 'A starter lore file: fill in what you want, delete what you don\'t, and upload it with `/ai lore set`. The notes in comment marks are removed when you upload.',
    files: [new AttachmentBuilder(Buffer.from(LORE_TEMPLATE, 'utf8'), { name: 'lore-template.md' })],
    allowedMentions: { parse: [] },
  };
}

/** Download an attachment's text, with a timeout. Null on any failure. */
export async function fetchAttachmentText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return new TextDecoder('utf-8').decode(await res.arrayBuffer());
  } catch {
    return null;
  }
}
