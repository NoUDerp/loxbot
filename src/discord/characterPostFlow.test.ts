import Database from 'better-sqlite3';
import { Collection, MessageFlags, MessageReferenceType, MessageType } from 'discord.js';
import type { Message } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { avatarFor, hookChannel, isOwnWebhookPost, repost, toIncoming, WebhookCache, type HookChannel, type HookPort, type SendOptions } from './characterPostFlow.js';

const NOW = Date.UTC(2026, 11, 14, 12);

function fakeHook(log: string[], name = 'h1', fail?: unknown): HookPort & { sent: SendOptions[] } {
  const sent: SendOptions[] = [];
  let n = 0;
  return {
    sent,
    async send(o) {
      if (fail) throw fail;
      sent.push(o);
      log.push(`send ${name} ${o.content}`);
      return { id: `${name}-m${++n}` };
    },
    async editMessage() {},
    async deleteMessage(id, threadId) { log.push(`delete copy ${id}${threadId ? ` in ${threadId}` : ''}`); },
  };
}

function fakeChannel(log: string[], own: HookPort | null, fresh: () => HookPort, id = 'c1'): HookChannel & { created: number } {
  const ch = {
    id,
    created: 0,
    async ownHook() { log.push('fetch hooks'); return own; },
    async createHook() { ch.created++; log.push('create hook'); return fresh(); },
  };
  return ch;
}

const send: SendOptions = { content: 'Hello.', username: 'Vael', avatarURL: 'https://a/b.png', files: [] };

describe('WebhookCache', () => {
  it("reuses the bot's own webhook, found once, and creates one only when there is none — once, however many ask", async () => {
    const log: string[] = [];
    const cache = new WebhookCache();
    const own = fakeHook(log);
    const ch = fakeChannel(log, own, () => fakeHook(log, 'new'));
    expect(await cache.get(ch)).toBe(own);
    expect(await cache.get(ch)).toBe(own);
    expect(log).toEqual(['fetch hooks']);

    const none = fakeChannel(log, null, () => fakeHook(log, 'new'), 'c2');
    const [a, b] = await Promise.all([cache.get(none), cache.get(none)]);
    expect(a).toBe(b);
    expect(none.created).toBe(1);
  });

  it('makes a new webhook once when Discord says the old one is gone', async () => {
    const log: string[] = [];
    const cache = new WebhookCache();
    const gone = fakeHook(log, 'old', { code: 10015 });
    const ch = fakeChannel(log, gone, () => fakeHook(log, 'new'));
    const r = await cache.send(ch, send);
    expect(r.id).toBe('new-m1');
    expect(ch.created).toBe(1);
  });

  it('passes any other error on', async () => {
    const cache = new WebhookCache();
    const ch = fakeChannel([], fakeHook([], 'h', { code: 50013 }), () => fakeHook([]));
    await expect(cache.send(ch, send)).rejects.toMatchObject({ code: 50013 });
  });
});

describe('repost', () => {
  const db = () => {
    const d = new Database(':memory:');
    applySchema(d);
    return d;
  };

  it('sends, records who wrote it, then deletes the original', async () => {
    const log: string[] = [];
    const d = db();
    const ch = fakeChannel(log, fakeHook(log), () => fakeHook(log));
    const out = await repost({
      db: d, now: NOW, cache: new WebhookCache(), channel: ch, send, authorId: 'u1', postedIn: 'c1',
      deleteOriginal: async () => { log.push(`delete original (recorded: ${!!findCharacterPost(d, 'h1-m1')})`); },
    });
    expect(out).toBe('reposted');
    expect(log).toEqual(['fetch hooks', 'send h1 Hello.', 'delete original (recorded: true)']);
    expect(findCharacterPost(d, 'h1-m1')).toEqual({ messageId: 'h1-m1', userId: 'u1', channelId: 'c1', at: NOW });
  });

  it('never leaves two: if the original stays, the copy goes, and so does its record', async () => {
    const log: string[] = [];
    const d = db();
    const ch = fakeChannel(log, fakeHook(log), () => fakeHook(log));
    const out = await repost({
      db: d, now: NOW, cache: new WebhookCache(), channel: ch, send: { ...send, threadId: 't1' }, authorId: 'u1', postedIn: 't1',
      deleteOriginal: async () => { throw new Error('Missing Permissions'); },
    });
    expect(out).toBe('original kept');
    expect(log).toContain('delete copy h1-m1 in t1');
    expect(findCharacterPost(d, 'h1-m1')).toBeUndefined();
  });

  it('never leaves none: a failed send keeps the original', async () => {
    let deleted = false;
    const ch = fakeChannel([], fakeHook([], 'h', new Error('boom')), () => fakeHook([]));
    const out = await repost({
      db: db(), now: NOW, cache: new WebhookCache(), channel: ch, send, authorId: 'u1', postedIn: 'c1',
      deleteOriginal: async () => { deleted = true; },
    });
    expect(out).toBe('send failed');
    expect(deleted).toBe(false);
  });

  it('posts in the order typed, per channel', async () => {
    const log: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const hook: HookPort = {
      async send(o) {
        if (o.content === 'first') await slow;
        log.push(o.content);
        return { id: o.content };
      },
      async editMessage() {},
      async deleteMessage() {},
    };
    const ch = fakeChannel([], hook, () => hook, 'c9');
    const cache = new WebhookCache();
    const d = db();
    const base = { db: d, now: NOW, cache, channel: ch, authorId: 'u1', postedIn: 'c9', deleteOriginal: async () => {} };
    const a = repost({ ...base, send: { ...send, content: 'first' } });
    const b = repost({ ...base, send: { ...send, content: 'second' } });
    await new Promise((r) => setTimeout(r, 5));
    release();
    await Promise.all([a, b]);
    expect(log).toEqual(['first', 'second']);
  });
});

describe('avatarFor', () => {
  const fallback = 'https://cdn.discordapp.com/avatars/1/x.png';
  it('uses an https portrait that has not expired', () => {
    expect(avatarFor('https://example.com/vael.png', NOW, fallback)).toBe('https://example.com/vael.png');
    const later = Math.floor(NOW / 1000 + 3600).toString(16);
    expect(avatarFor(`https://cdn.discordapp.com/attachments/1/2/v.png?ex=${later}&is=0&hm=0`, NOW, fallback)).toContain(`ex=${later}`);
  });

  it("falls back to the member's avatar otherwise", () => {
    const past = Math.floor(NOW / 1000 - 60).toString(16);
    for (const p of [null, '', 'not a url', 'http://example.com/v.png', `https://media.discordapp.net/attachments/1/2/v.png?ex=${past}`])
      expect(avatarFor(p, NOW, fallback), String(p)).toBe(fallback);
  });
});

describe('toIncoming', () => {
  const base = {
    inGuild: () => true, author: { id: 'u1', bot: false }, webhookId: null, system: false, type: MessageType.Default,
    channelId: 'c1', channel: { isThread: () => false }, content: 'Hi', stickers: { size: 0 }, poll: null,
    attachments: Object.assign(new Map([['a', { size: 5 }], ['b', { size: 7 }]]), { reduce<T>(this: Map<string, { size: number }>, f: (n: T, a: { size: number }) => T, init: T) { return [...this.values()].reduce(f, init); } }),
    reference: null, flags: { has: () => false },
  };
  const make = (over: Record<string, unknown>) => toIncoming({ ...base, ...over } as unknown as Message);

  it('reads a member message, with its attachments', () => {
    expect(make({})).toEqual({
      inGuild: true, authorId: 'u1', fromPerson: true, type: 'default', channelId: 'c1', parentId: null,
      content: 'Hi', stickers: 0, poll: false, attachments: 2, attachmentBytes: 12,
    });
  });

  it('knows threads, replies, bots, webhooks, forwards and voice messages', () => {
    expect(make({ channelId: 't1', channel: { isThread: () => true, parentId: 'c1' } })).toMatchObject({ channelId: 't1', parentId: 'c1' });
    expect(make({ type: MessageType.Reply })).toMatchObject({ type: 'reply' });
    expect(make({ type: MessageType.ChannelPinnedMessage })).toMatchObject({ type: 'other' });
    expect(make({ reference: { type: MessageReferenceType.Forward } })).toMatchObject({ type: 'other' });
    expect(make({ flags: { has: (f: number) => f === MessageFlags.IsVoiceMessage } })).toMatchObject({ type: 'other' });
    expect(make({ author: { id: 'b', bot: true } })).toMatchObject({ fromPerson: false });
    expect(make({ webhookId: 'w1' })).toMatchObject({ fromPerson: false });
  });
});

describe('the review of 2026-12-14', () => {
  const db = () => {
    const d = new Database(':memory:');
    applySchema(d);
    return d;
  };

  it("a post that can't be recorded is taken down again, and the original stays", async () => {
    const log: string[] = [];
    const d = db();
    d.exec('DROP TABLE character_posts');
    let deleted = false;
    const out = await repost({
      db: d, now: NOW, cache: new WebhookCache(), channel: fakeChannel(log, fakeHook(log), () => fakeHook(log)), send, authorId: 'u1', postedIn: 'c1',
      deleteOriginal: async () => { deleted = true; },
    });
    expect(out).toBe('original kept');
    expect(deleted).toBe(false);
    expect(log).toContain('delete copy h1-m1');
  });

  it("works out what to send in the channel's turn, and can leave it as typed", async () => {
    const order: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const hook: HookPort = { async send(o) { order.push(o.content); return { id: o.content }; }, async editMessage() {}, async deleteMessage() {} };
    const ch = fakeChannel([], hook, () => hook, 'c7');
    const base = { db: db(), now: NOW, cache: new WebhookCache(), channel: ch, authorId: 'u1', postedIn: 'c7', deleteOriginal: async () => {} };
    // The reply's lookup is slow; the message typed after it still posts after it.
    const a = repost({ ...base, send: async () => { await slow; return { ...send, content: 'reply' }; } });
    const b = repost({ ...base, send: { ...send, content: 'later' } });
    const c = repost({ ...base, send: async () => null });
    await new Promise((r) => setTimeout(r, 5));
    release();
    expect(await Promise.all([a, b, c])).toEqual(['reposted', 'reposted', 'left as typed']);
    expect(order).toEqual(['reply', 'later']);
  });

  it('finds the webhook to edit or delete with, never making one', async () => {
    const log: string[] = [];
    const none = fakeChannel(log, null, () => fakeHook(log));
    expect(await new WebhookCache().find(none)).toBeNull();
    expect(none.created).toBe(0);
    const own = fakeHook(log);
    expect(await new WebhookCache().find(fakeChannel(log, own, () => fakeHook(log)))).toBe(own);
  });

  it("knows this bot's webhook posts, and nobody else's", () => {
    expect(isOwnWebhookPost({ webhookId: 'w', applicationId: 'app' }, 'app')).toBe(true);
    expect(isOwnWebhookPost({ webhookId: 'w', applicationId: 'other' }, 'app')).toBe(false);
    expect(isOwnWebhookPost({ webhookId: 'w', applicationId: null }, undefined)).toBe(false);
    expect(isOwnWebhookPost({ webhookId: null, applicationId: 'app' }, 'app')).toBe(false);
    // A slash command's public reply carries the app's own id as its webhook id (review, 2026-12-17).
    expect(isOwnWebhookPost({ webhookId: 'app', applicationId: 'app' }, 'app')).toBe(false);
  });
});

describe('hookChannel', () => {
  const discordHook = (applicationId: string, token: string | null) => {
    const calls: unknown[] = [];
    return {
      calls, applicationId, token, isIncoming: () => true,
      send: async (o: unknown) => { calls.push(['send', o]); return { id: 'm1' }; },
      editMessage: async (id: string, o: unknown) => { calls.push(['edit', id, o]); },
      deleteMessage: async (id: string, t?: string) => { calls.push(['delete', id, t]); },
    };
  };

  it("uses only this bot's own webhook with a token; never pings; suppresses embeds when asked", async () => {
    const mine = discordHook('app', 'tok');
    const channel = {
      id: 'c1',
      fetchWebhooks: async () => new Collection([['a', discordHook('other', 'tok')], ['b', discordHook('app', null)], ['c', mine]]),
      createWebhook: async () => { throw new Error('should not create'); },
    };
    const port = (await hookChannel(channel as never, 'app').ownHook())!;
    await port.send({ ...send, suppressEmbeds: true });
    await port.send(send);
    await port.editMessage('m1', { content: 'x' });
    expect(mine.calls).toEqual([
      ['send', { content: 'Hello.', username: 'Vael', avatarURL: 'https://a/b.png', files: [], allowedMentions: { parse: [] }, flags: MessageFlags.SuppressEmbeds }],
      ['send', { content: 'Hello.', username: 'Vael', avatarURL: 'https://a/b.png', files: [], allowedMentions: { parse: [] } }],
      ['edit', 'm1', { content: 'x', allowedMentions: { parse: [] } }],
    ]);
    const none = { id: 'c2', fetchWebhooks: async () => new Collection([['a', discordHook('other', 'tok')]]), createWebhook: async () => mine };
    expect(await hookChannel(none as never, 'app').ownHook()).toBeNull();
  });
});
