/**
 * Character posts on Discord (src/world/characterPosts.ts decides): the
 * player's message is sent again through this bot's webhook in the location's
 * channel — under the character's name and portrait, into the thread if it was
 * one — then recorded, then the original deleted. Never two copies: if the
 * delete fails, the copy goes. Never none: if the send fails, the original
 * stays. Sends are serialized per channel, so a short text can't overtake an
 * earlier upload. Plain player text: no AI, no cost.
 */
import {
  MessageFlags, MessageReferenceType, MessageType, PermissionFlagsBits,
  type Client, type GuildMember, type Message, type TextChannel, type Webhook, type WebhookType,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost, recordCharacterPost } from '../db/repositories/characterPosts.js';
import { getCharacterProfile } from '../db/repositories/players.js';
import type { Db } from '../types.js';
import { MAX_POST_CHARS, messagePlace, outOfCharacter, planCharacterPost, replyHeader, type IncomingMessage } from '../world/characterPosts.js';
import { noteTalk } from '../world/familiarity.js';
import { getSceneLineCount, isAiBlocked, isNarrationEnabled } from '../ai/narration.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { foldLater } from '../ai/storyFold.js';
import { noteWhereActed } from '../world/roomPresence.js';
import { postModFeed } from './aiIdentity.js';

export const WEBHOOK_NAME = 'Character posts';
/** Discord's "Unknown Webhook": someone deleted it. */
const UNKNOWN_WEBHOOK = 10015;

export interface SendOptions {
  content: string;
  username: string;
  avatarURL: string;
  files: { attachment: string; name: string; description?: string }[];
  threadId?: string;
  /** The player can't embed links here: neither can their character. */
  suppressEmbeds?: boolean;
}

/** A webhook, as far as posting needs one. */
export interface HookPort {
  send(o: SendOptions): Promise<{ id: string }>;
  editMessage(messageId: string, o: { content: string; threadId?: string }): Promise<unknown>;
  deleteMessage(messageId: string, threadId?: string): Promise<unknown>;
}

/** A location's channel, as far as its webhook goes. */
export interface HookChannel {
  id: string;
  /** This bot's webhook in the channel, if it has one (it survives restarts). */
  ownHook(): Promise<HookPort | null>;
  createHook(): Promise<HookPort>;
}

const isUnknownWebhook = (err: unknown) => (err as { code?: unknown })?.code === UNKNOWN_WEBHOOK;

/** One webhook per channel: found or created once, forgotten when Discord says it's gone. */
export class WebhookCache {
  private hooks = new Map<string, HookPort>();
  private pending = new Map<string, Promise<HookPort>>();

  /** The channel's webhook; `fresh` skips the lookup (the one found was deleted). */
  async get(channel: HookChannel, fresh = false): Promise<HookPort> {
    const known = this.hooks.get(channel.id);
    if (known) return known;
    let job = this.pending.get(channel.id);
    if (!job) {
      job = (async () => (fresh ? null : await channel.ownHook()) ?? channel.createHook())();
      this.pending.set(channel.id, job);
    }
    try {
      const hook = await job;
      this.hooks.set(channel.id, hook);
      return hook;
    } finally {
      // Only this lookup's own entry: a newer one (after a forget) stays.
      if (this.pending.get(channel.id) === job) this.pending.delete(channel.id);
    }
  }

  /** The channel's webhook if it has one, never creating one (to edit or delete a post). */
  async find(channel: HookChannel): Promise<HookPort | null> {
    const known = this.hooks.get(channel.id) ?? (await channel.ownHook());
    if (known) this.hooks.set(channel.id, known);
    return known;
  }

  forget(channelId: string): void {
    this.hooks.delete(channelId);
  }

  /** Send through the channel's webhook; once more through a new one if it was deleted. */
  async send(channel: HookChannel, o: SendOptions): Promise<{ hook: HookPort; id: string }> {
    const hook = await this.get(channel);
    try {
      return { hook, id: (await hook.send(o)).id };
    } catch (err) {
      if (!isUnknownWebhook(err)) throw err;
      this.forget(channel.id);
      const fresh = await this.get(channel, true);
      return { hook: fresh, id: (await fresh.send(o)).id };
    }
  }
}

/**
 * The picture to post under: the portrait if it is an https link that hasn't
 * expired (Discord attachment links carry their expiry, `ex`, in hex seconds),
 * else the member's own avatar.
 */
export function avatarFor(portrait: string | null | undefined, now: number, fallback: string): string {
  if (!portrait) return fallback;
  let url: URL;
  try {
    url = new URL(portrait);
  } catch {
    return fallback;
  }
  if (url.protocol !== 'https:') return fallback;
  const ex = url.searchParams.get('ex');
  if (/(^|\.)discordapp\.(com|net)$/.test(url.hostname) && ex && /^[0-9a-f]+$/i.test(ex) && parseInt(ex, 16) * 1000 <= now) return fallback;
  return url.toString();
}

const queues = new Map<string, Promise<unknown>>();
/** Run jobs for one channel in order. */
function inOrder<T>(channelId: string, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(channelId) ?? Promise.resolve()).catch(() => {}).then(job);
  queues.set(channelId, next);
  void next.catch(() => {}).then(() => {
    if (queues.get(channelId) === next) queues.delete(channelId);
  });
  return next;
}

export interface RepostDeps {
  db: Db;
  now: number;
  cache: WebhookCache;
  channel: HookChannel;
  /** What to send, or how to work it out in turn (a reply's line is looked up in the queue); null: leave it as typed. */
  send: SendOptions | (() => Promise<SendOptions | null>);
  authorId: string;
  /** Where the original was: the channel, or the thread. */
  postedIn: string;
  deleteOriginal(): Promise<unknown>;
  /** Once reposted (story memory, 2026-12-27): the copy's message id. Never in the way of the post. */
  onReposted?: (messageId: string) => void;
}

export type RepostOutcome = 'reposted' | 'send failed' | 'original kept' | 'left as typed';

/** Send, record, delete the original — or undo the copy. Never throws. */
export async function repost(d: RepostDeps): Promise<RepostOutcome> {
  return inOrder(d.channel.id, async () => {
    let send: SendOptions | null;
    try {
      send = typeof d.send === 'function' ? await d.send() : d.send;
    } catch (err) {
      console.warn('Character post not composed:', err);
      return 'left as typed';
    }
    if (!send) return 'left as typed';
    let sent: { hook: HookPort; id: string };
    try {
      sent = await d.cache.send(d.channel, send);
    } catch (err) {
      console.warn('Character post not sent:', err);
      return 'send failed';
    }
    try {
      recordCharacterPost(d.db, { messageId: sent.id, userId: d.authorId, channelId: d.postedIn, at: d.now });
      await d.deleteOriginal();
    } catch (err) {
      // Unrecorded or undeletable: the copy goes, so there are never two and never an orphan.
      console.warn('Character post not recorded or original not deleted; removing the copy:', err);
      try { forgetCharacterPost(d.db, sent.id); } catch { /* the record may never have been written */ }
      await sent.hook.deleteMessage(sent.id, send.threadId).catch((e) => console.warn('Copy not removed either:', e));
      return 'original kept';
    }
    try {
      d.onReposted?.(sent.id);
    } catch (err) {
      console.warn('A reposted post was not remembered:', err);
    }
    return 'reposted';
  });
}

/** What the decision needs from a discord.js message. */
export function toIncoming(m: Message): IncomingMessage {
  const forward = m.reference?.type === MessageReferenceType.Forward;
  const voice = m.flags.has(MessageFlags.IsVoiceMessage);
  const type = forward || voice ? 'other' : m.type === MessageType.Default ? 'default' : m.type === MessageType.Reply ? 'reply' : 'other';
  return {
    inGuild: m.inGuild(),
    authorId: m.author.id,
    fromPerson: !m.author.bot && !m.webhookId && !m.system,
    type,
    channelId: m.channelId,
    parentId: m.channel.isThread() ? m.channel.parentId : null,
    content: m.content,
    stickers: m.stickers.size,
    poll: !!m.poll,
    attachments: m.attachments.size,
    attachmentBytes: m.attachments.reduce((n, a) => n + a.size, 0),
  };
}

/** A discord.js text channel as a HookChannel: this bot's webhooks are the ones its application made. */
export function hookChannel(channel: TextChannel, appId: string): HookChannel {
  const port = (h: Awaited<ReturnType<TextChannel['createWebhook']>>): HookPort => ({
    send: ({ suppressEmbeds, ...o }) => h.send({ ...o, allowedMentions: { parse: [] }, ...(suppressEmbeds ? { flags: MessageFlags.SuppressEmbeds } : {}) }),
    editMessage: (id, o) => h.editMessage(id, { ...o, allowedMentions: { parse: [] } }),
    deleteMessage: (id, threadId) => h.deleteMessage(id, threadId),
  });
  return {
    id: channel.id,
    ownHook: async () => {
      const hooks = await channel.fetchWebhooks();
      const own = hooks.find((h): h is Webhook<WebhookType.Incoming> => h.isIncoming() && h.applicationId === appId && !!h.token);
      return own ? port(own) : null;
    },
    createHook: async () => port(await channel.createWebhook({ name: WEBHOOK_NAME, reason: 'Characters post their players\' messages' })),
  };
}

const cache = new WebhookCache();
const alerted = new Set<string>();

/** Where a character post lives: its location's channel, and the thread if it is in one. */
export function postPlace(m: Message): { channelId: string; threadId?: string } {
  return m.channel.isThread() && m.channel.parentId ? { channelId: m.channel.parentId, threadId: m.channelId } : { channelId: m.channelId };
}

/** This bot's webhook for a character post, for editing or deleting it (never made for that); null if there is none. */
export async function hookForPost(m: Message<true>): Promise<HookPort | null> {
  const { channelId } = postPlace(m);
  const channel = m.guild.channels.cache.get(channelId);
  const appId = m.client.application?.id;
  if (!channel || !('fetchWebhooks' in channel) || channel.isThread() || !appId) return null;
  return cache.find(hookChannel(channel as TextChannel, appId));
}

/**
 * Whether a message is a character post by this bot's webhook, recorded or not
 * (the record lasts 180 days). A slash command's public reply has the app's own
 * id as its webhook id: that's no post, and not a member's to delete (review, 2026-12-17).
 */
export function isOwnWebhookPost(m: Pick<Message, 'webhookId' | 'applicationId'>, appId: string | undefined): boolean {
  return !!m.webhookId && !!appId && m.applicationId === appId && m.webhookId !== appId;
}

/** The once-per-restart line to the mod-feed when the bot can't post as characters in a channel. */
async function missingPermission(client: Client, db: Db, guildId: string, channelId: string): Promise<void> {
  if (alerted.has(guildId)) return;
  alerted.add(guildId);
  await postModFeed(client, db, `🔧 Character posts are on, but I need **Manage Webhooks** and **Manage Messages** in <#${channelId}> (and wherever else they're missing); messages there stay as typed. (Character posts are on by default; \`/gm config character-posts enabled:false\` turns them off.) I'll say this once until I restart.`);
}

/** The messageCreate handler: repost a player's message as their character, when it should be. Never throws. */
export async function handleCharacterPost(m: Message, now: number = Date.now()): Promise<RepostOutcome | 'left as typed'> {
  if (!m.inGuild() || m.author.bot || m.webhookId) return 'left as typed';
  const db = getDb(m.guildId);
  const incoming = toIncoming(m);
  // Talking (2026-12-21): any in-character line in a place, reposted or not, brings its writer to know those around.
  const place = messagePlace(db, incoming);
  // Not a pin notice, a forward or a voice message (review): only something written.
  if (place && incoming.type !== 'other' && !m.system && !outOfCharacter(m.content)) {
    // Where they are (2026-12-20): a line in a room's thread puts them in it; one in the place's channel, out.
    // Never in the way of the post.
    try {
      noteWhereActed(db, m.author.id, m.channelId, now);
    } catch (err) {
      console.warn('Could not note where a character post was made:', err);
    }
    noteTalk(db, m.author.id, { channelId: m.channelId, locationId: place.id }, now);
  }
  const plan = planCharacterPost(db, incoming);
  if (!plan.post) return 'left as typed';

  const channel = m.guild.channels.cache.get(plan.channelId);
  const me = m.guild.members.me;
  const appId = m.client.application?.id;
  if (!channel || !channel.isTextBased() || channel.isThread() || !('fetchWebhooks' in channel) || !me || !appId) return 'left as typed';
  if (!channel.permissionsFor(me).has([PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.ManageMessages])) {
    await missingPermission(m.client, db, m.guildId, channel.id).catch(() => {});
    return 'left as typed';
  }

  const member = m.member as GuildMember | null;
  const fallbackAvatar = member?.displayAvatarURL() ?? m.author.displayAvatarURL();
  const canEmbed = !!member && m.channel.permissionsFor(member)?.has(PermissionFlagsBits.EmbedLinks) === true;
  return repost({
    db, now, cache,
    channel: hookChannel(channel as TextChannel, appId),
    // In the channel's queue, so a later message can't overtake a reply while its target is looked up.
    send: async () => {
      let content = m.content;
      if (m.type === MessageType.Reply && m.reference?.messageId) {
        const target = await m.fetchReference().catch(() => null);
        if (target) {
          const name = target.webhookId ? target.author.username : (target.member?.displayName ?? target.author.displayName);
          content = `${replyHeader(name, target.url)}\n${content}`;
        }
      }
      if (content.length > MAX_POST_CHARS) return null;
      return {
        content,
        username: plan.name,
        avatarURL: avatarFor(getCharacterProfile(db, m.author.id)?.portrait_url, now, fallbackAvatar),
        files: m.attachments.map((a) => ({ attachment: a.url, name: a.name, ...(a.description ? { description: a.description } : {}) })),
        ...(plan.threadId ? { threadId: plan.threadId } : {}),
        ...(canEmbed ? {} : { suppressEmbeds: true }),
      };
    },
    authorId: m.author.id,
    postedIn: m.channelId,
    deleteOriginal: () => m.delete(),
    // The scene (story memory, 2026-12-27): the post as written, under the copy that stays.
    onReposted: (id) => rememberPost(db, { channelId: m.channelId, messageId: id, authorId: m.author.id, characterName: plan.name, content: m.cleanContent ?? m.content, at: now }),
  });
}

/**
 * A player's post reposted as their character becomes a line of the scene (story memory, 2026-12-27; the user:
 * only players who have "post as character" on): "Name: text", with its author, under the copy's message. Not while
 * scene-lines is 0 or narration is off, nor from an AI-blocked player.
 */
export function rememberPost(db: Db, p: { channelId: string; messageId: string; authorId: string; characterName: string; content: string; at: number }): void {
  const content = p.content.trim();
  if (!content || getSceneLineCount(db) === 0 || !isNarrationEnabled(db) || isAiBlocked(db, p.authorId)) return;
  recordSceneLine(db, { channelId: p.channelId, messageId: p.messageId, text: `${p.characterName}: ${content}`, at: p.at, kind: 'player', authorId: p.authorId });
  foldLater(db, p.channelId);
}
