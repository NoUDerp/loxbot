/**
 * Characters post their players' messages (like Tupperbox): a player's message
 * in a game location — or a room thread there — is reposted under their
 * character's name and portrait, and the original deleted
 * (src/discord/characterPostFlow.ts). This is the decision, with no Discord in
 * it: anything that doesn't fit stays exactly as typed, and the reason says
 * why (for tests and logs, never shown).
 */
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { getBotName, getMudAiName, getSafetyAiName, getWorldAiName, isCharacterPostsEnabled } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { getRoom } from '../db/repositories/rooms.js';
import type { Db, LocationRow } from '../types.js';

/** A webhook message's limit (a member with Nitro can type 4,000). */
export const MAX_POST_CHARS = 2000;
/** Attachments re-uploaded through the webhook, in all: the smallest upload limit a server can have. */
export const MAX_POST_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Typed first, these keep a message out of character (left as typed). */
export const OUT_OF_CHARACTER_PREFIXES = ['\\', '((', '//'];

/** What the flow knows about a new message, from discord.js. */
export interface IncomingMessage {
  inGuild: boolean;
  authorId: string;
  /** A member, not a bot, a webhook or Discord itself. */
  fromPerson: boolean;
  /** Only ordinary messages and replies are reposted: forwards, voice messages, polls and system messages stay. */
  type: 'default' | 'reply' | 'other';
  channelId: string;
  /** The thread's channel, when the message is in a thread. */
  parentId: string | null;
  content: string;
  stickers: number;
  poll: boolean;
  attachments: number;
  attachmentBytes: number;
}

export type PostPlan =
  | { post: true; name: string; locationId: string; channelId: string; threadId?: string }
  | { post: false; reason: string };

const no = (reason: string): PostPlan => ({ post: false, reason });

/** The active place a message was written in: a location's channel, or a room thread there. */
export function messagePlace(db: Db, m: Pick<IncomingMessage, 'channelId' | 'parentId'>): LocationRow | null {
  const room = m.parentId ? getRoom(db, m.channelId) : undefined;
  const locationId = m.parentId ? (room?.location_id === m.parentId ? room.location_id : null) : m.channelId;
  const location = locationId ? getLocation(db, locationId) : undefined;
  return location?.state === 'active' ? location : null;
}

/** A line marked out of character (`\\`, `((` or `//` first). */
export const outOfCharacter = (content: string): boolean => OUT_OF_CHARACTER_PREFIXES.some((p) => content.trimStart().startsWith(p));

export function planCharacterPost(db: Db, m: IncomingMessage): PostPlan {
  if (!m.inGuild) return no('not in a server');
  if (!m.fromPerson) return no('not a person');
  if (!isCharacterPostsEnabled(db)) return no('off on this server');
  if (m.type === 'other') return no('not this kind of message');

  const location = messagePlace(db, m);
  if (!location) return no('not a game location');

  const player = getPlayer(db, m.authorId);
  if (!player || player.state !== 'active') return no('no character');
  if (!player.post_as_character) return no('the player has it off');
  if (player.current_location_id !== location.id) return no('the character is elsewhere');

  if (outOfCharacter(m.content)) return no('out of character');
  if (m.content.length > MAX_POST_CHARS) return no('too long');
  if (!m.content.trim() && m.attachments === 0) return no('nothing to post');
  if (m.stickers > 0 || m.poll) return no('a sticker or a poll');
  if (m.attachmentBytes > MAX_POST_ATTACHMENT_BYTES) return no('attachments too big');
  // Left under the player's own name, for the mods: the bot never carries it.
  if (profileTextProblem(db, m.content)) return no('a blocked word');

  const name = webhookName(player.character_name);
  if (!name) return no("a name Discord won't take");
  if (impersonates(db, m.authorId, name)) return no("the narrator's or another character's name");
  return { post: true, name, locationId: location.id, channelId: location.id, ...(m.parentId ? { threadId: m.channelId } : {}) };
}

/** Whether a player's messages are reposted as their character now: the bot reads messages, and the server's and the player's switches are on. */
export function postsAsCharacterNow(db: Db, userId: string, readsMessages: boolean): boolean {
  return readsMessages && isCharacterPostsEnabled(db) && getPlayer(db, userId)?.post_as_character === 1;
}

/**
 * The name to post under, or null where Discord refuses it: a webhook name
 * can't contain "discord" or "clyde", nor be "everyone" or "here".
 */
export function webhookName(name: string): string | null {
  const n = name.trim();
  if (!n || /discord|clyde/i.test(n) || /^(?:everyone|here)$/i.test(n)) return null;
  return n;
}

const sameName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Whether posting under this name would pass for someone else: the game's
 * AI voices, the bot's own name when a GM gave it one (2026-12-17; else it is
 * the narrator's), or another active character with the same name (the
 * review of 2026-12-14).
 */
export function impersonates(db: Db, userId: string, name: string): boolean {
  const n = sameName(name);
  const voices = [getWorldAiName(db), getMudAiName(db), getSafetyAiName(db), getBotName(db) ?? ''].filter(Boolean);
  if (voices.some((ai) => sameName(ai) === n)) return true;
  const others = db.prepare("SELECT character_name FROM players WHERE state = 'active' AND user_id != ?").all(userId) as { character_name: string }[];
  return others.some((o) => sameName(o.character_name) === n);
}

/** Markdown, link and mention characters, inert in the reply line. */
const inert = (s: string) => s.replace(/([\\*_~`|@[\]<>#])/g, '\\$1');

/** A reply's first line: who it answers, and a link to it. */
export function replyHeader(name: string, url: string): string {
  return `-# ↪ replying to ${inert(name)}: ${url}`;
}

/** A post's reply line, kept out of the edit form and put back after. */
export function splitReplyHeader(content: string): { header: string | null; body: string } {
  const nl = content.indexOf('\n');
  const first = nl === -1 ? content : content.slice(0, nl);
  if (!first.startsWith('-# ↪ replying to ')) return { header: null, body: content };
  return { header: first, body: nl === -1 ? '' : content.slice(nl + 1) };
}

/** Why an edit can't be saved, in words for its author, or null: the same checks as a new post. */
export function editProblem(db: Db, text: string, header: string | null, attachments: number): string | null {
  if (!text.trim() && attachments === 0) return 'A post needs some text. Nothing was changed.';
  const room = MAX_POST_CHARS - (header ? header.length + 1 : 0);
  if (text.length > room) return `That's too long: at most ${room} characters here. Nothing was changed.`;
  if (profileTextProblem(db, text)) return 'That contains a word that is not allowed here. Nothing was changed.';
  return null;
}

/**
 * The sheet's switch for posting as the character: its label, and the line
 * above the sheet. `reading`: whether the bot gets message text at all; when
 * it doesn't, nothing is reposted, and the switch is only kept for later.
 */
export function postAsButton(name: string, on: boolean, reading = true): { label: string; on: boolean; note: string } {
  const label = (on ? `Posting as ${name} ✓` : `Post as ${name}`).slice(0, 80);
  if (!reading) {
    return {
      label, on,
      note: `Character posts aren't running on this bot yet (it can't read messages), so nothing is reposted. Your switch is **${on ? 'on' : 'off'}** for when they start.`,
    };
  }
  return on
    ? {
        label: `Posting as ${name} ✓`.slice(0, 80), on,
        note: `Your messages in game channels are reposted as **${inert(name)}** (with your portrait, which anyone there can see). Start one with \`\\\`, \`((\` or \`//\` to speak as yourself. To edit or delete a post, right-click or long-press it → **Apps**; \`/edit\` edits your latest; react ❌ to delete. The narrator remembers your posts too, as part of the scene. Press the button to stop.`,
      }
    : {
        label: `Post as ${name}`.slice(0, 80), on,
        note: `Press **Post as…** to have your messages in game channels reposted under your character's name and portrait, and remembered by the narrator as part of the scene.`,
      };
}
