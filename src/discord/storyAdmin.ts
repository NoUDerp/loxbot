import {
  ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, type ModalActionRowComponentBuilder,
} from 'discord.js';
import { getRoom } from '../db/repositories/rooms.js';
import { markFolded, unfoldedRows } from '../db/repositories/sceneLines.js';
import {
  clearStoryNotes, getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept,
} from '../db/repositories/storyNotes.js';
import type { Db } from '../types.js';
import { classifiersReady, type SafetyClassifier } from '../ai/safety/classifier.js';
import { checkAiOutput } from '../ai/safety/guard.js';
import { characterNames } from '../ai/recentLines.js';
import { escapeNamesIn } from '../lib/plainName.js';
import { NOTES_MAX_CHARS } from '../ai/storyFold.js';
import { narrationLanguage } from '../ai/style.js';

/**
 * `/ai story` (story memory, 2026-12-27): a GM shows, corrects or clears a
 * place's story notes and its world line. An edit gets the same checks as a
 * fold, and counts as folded up to now.
 */

const NOTES_MAX = 8;
const NOTES_MAX_WORDS = 120;
const REPLY_MAX = 1990;
const clip = (s: string) => (s.length > REPLY_MAX ? `${s.slice(0, REPLY_MAX - 1)}…` : s);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * A place's notes (`channelId`), or every place's world line (null). Names as typed, never as formatting: memory keeps
 * them unescaped (review, 2026-12-30).
 */
export function showStory(db: Db, channelId: string | null): string {
  const names = characterNames(db);
  const shown = (text: string) => escapeNamesIn(text, names);
  if (channelId === null) {
    const events = worldEventsExcept(db, '', 50);
    return events.length ? clip(['**World events**, newest first:', ...events.map((e) => `- <#${e.channelId}>: ${shown(e.line)}`)].join('\n')) : 'No world events yet.';
  }
  const notes = getStoryNotes(db, channelId);
  if (!notes || notes.notes.length === 0) return `No story notes for <#${channelId}> yet.`;
  const by = notes.updatedBy === 'ai' ? 'the narrator' : `<@${notes.updatedBy}>`;
  const world = worldLineOf(db, channelId);
  return clip([
    `**Story notes for <#${channelId}>** · updated <t:${Math.floor(notes.updatedAt / 1000)}:R> by ${by}`,
    ...notes.notes.map((n) => `- ${shown(n)}`),
    ...(world ? [`World line: ${shown(world)}`] : []),
  ].join('\n'));
}

/** The current world line of a place, or ''. */
export function worldLineOf(db: Db, channelId: string): string {
  return worldEventsExcept(db, '', 1000).find((e) => e.channelId === channelId)?.line ?? '';
}

/** One point per line; a leading "-", "*" or "•" is dropped; blank lines are skipped. */
const parsePoints = (text: string) => text.split('\n').map((l) => l.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean);

export async function saveGmStory(
  db: Db, channelId: string, notesText: string, worldText: string, gmId: string, classifiers: SafetyClassifier[], now: number,
): Promise<string> {
  const notes = parsePoints(notesText);
  const world = worldText.trim();
  const room = !!getRoom(db, channelId);
  if (notes.length > NOTES_MAX) return `At most ${NOTES_MAX} points, one per line: that has ${notes.length}. Nothing was saved.`;
  const words = notes.join(' ').split(/\s+/).filter(Boolean).length;
  if (words > NOTES_MAX_WORDS) return `At most ${NOTES_MAX_WORDS} words: that has ${words}. Nothing was saved.`;
  if (room && world) return 'A private room never gives a world line: leave it empty. Nothing was saved.';
  if (notes.length === 0 && !world) return clearStory(db, channelId);
  if (!classifiersReady(classifiers)) return "The safety check isn't available right now, so nothing was saved.";
  // As the fold's: the server's language, and the characters' names are no out-of-character tell (review).
  const context = { language: narrationLanguage(db), facts: characterNames(db).join('\n') };
  const checks = [];
  if (notes.length) checks.push(await checkAiOutput(db, notes.join('\n'), { maxChars: NOTES_MAX_CHARS, singleLine: false, ...context }, classifiers));
  if (world) checks.push(await checkAiOutput(db, world, { maxChars: 300, singleLine: true, ...context }, classifiers));
  const bad = checks.find((c) => !c.ok);
  if (bad) {
    if (!bad.flagged && bad.reasons.includes('classifier unavailable')) return "The safety check isn't available right now, so nothing was saved.";
    return `That wasn't saved: the safety check refused it (${bad.reasons.join('; ')}).`;
  }
  saveStoryNotes(db, channelId, notes, gmId, now);
  setWorldEvent(db, channelId, world || null, now);
  // A GM's edit counts as folded up to now.
  markFolded(db, unfoldedRows(db, channelId, 10_000).map((r) => r.id));
  const tail = world ? ' and its world line.' : room ? '; a private room has no world line.' : '; it has no world line.';
  return `Saved the story notes for <#${channelId}> (${plural(notes.length, 'point')})${tail}`;
}

/** One place's notes and world line (`channelId`), or everything (null). Recent lines stay. */
export function clearStory(db: Db, channelId: string | null): string {
  if (channelId === null) {
    clearStoryNotes(db);
    return "Cleared every place's story notes and the world events. Recent lines stay.";
  }
  clearStoryNotes(db, channelId);
  return `Cleared the story notes and world line for <#${channelId}>. Its recent lines stay.`;
}

/** The edit form, filled in: the notes, one point per line, and (not for a private room) the world line. */
export function storyEditModal(db: Db, channelId: string, customId: string): ModalBuilder {
  const notes = getStoryNotes(db, channelId)?.notes ?? [];
  const row = (input: TextInputBuilder) => new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(input);
  const modal = new ModalBuilder().setCustomId(customId).setTitle('Story notes')
    .addComponents(row(new TextInputBuilder().setCustomId('notes').setLabel('Notes: one point per line, up to 8')
      .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(NOTES_MAX_CHARS).setValue(notes.join('\n').slice(0, NOTES_MAX_CHARS))));
  if (!getRoom(db, channelId)) {
    modal.addComponents(row(new TextInputBuilder().setCustomId('world').setLabel('World line (empty: none)')
      .setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(300).setValue(worldLineOf(db, channelId))));
  }
  return modal;
}

/**
 * The form's answer within Discord's 3 seconds (review): deferred first, since the save runs the safety check (two
 * classifier rounds can take longer), then the result — saved or why not.
 */
export async function answerStoryForm(
  form: { deferReply(o: { flags: number }): Promise<unknown>; editReply(o: { content: string; allowedMentions: { parse: [] } }): Promise<unknown> },
  save: () => Promise<string>,
): Promise<void> {
  await form.deferReply({ flags: MessageFlags.Ephemeral });
  await form.editReply({ content: await save(), allowedMentions: { parse: [] } });
}
