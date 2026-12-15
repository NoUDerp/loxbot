import Database from 'better-sqlite3';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { findCharacterPost, recordCharacterPost } from '../db/repositories/characterPosts.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const hook = { send: vi.fn(), editMessage: vi.fn(async () => {}), deleteMessage: vi.fn(async () => {}) };
vi.mock('../discord/characterPostFlow.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../discord/characterPostFlow.js')>()),
  hookForPost: async () => hook,
  postPlace: (m: { channelId: string; threadId?: string }) => ({ channelId: m.channelId, ...(m.threadId ? { threadId: m.threadId } : {}) }),
}));
const whoPosted = (await import('./whoPosted.js')).default;
const deletePost = (await import('./deletePost.js')).default;
const editPost = (await import('./editPost.js')).default;

function fake(opts: { messageId: string; userId?: string; content?: string; manage?: boolean; threadId?: string; submit?: string | null; ownWebhook?: boolean }) {
  const message = {
    webhookId: opts.ownWebhook ? 'hook' : null, applicationId: opts.ownWebhook ? 'app' : null,
    id: opts.messageId, channelId: 'c1', threadId: opts.threadId, content: opts.content ?? 'Hello.', author: { username: 'Vael *Corr*' },
    attachments: { size: 0 }, inGuild: () => true, delete: vi.fn(async () => {}),
  };
  const sub = { fields: { getTextInputValue: () => opts.submit ?? '' }, reply: vi.fn(async () => {}), deferReply: vi.fn(async () => {}), editReply: vi.fn(async () => {}) };
  const i = {
    guildId: 'g1', id: 'i1', user: { id: opts.userId ?? 'writer' }, targetMessage: message, client: { application: { id: 'app' } },
    memberPermissions: { has: (p: bigint) => !!opts.manage && p === PermissionFlagsBits.ManageMessages },
    editReply: vi.fn(async () => {}), reply: vi.fn(async () => {}), showModal: vi.fn(async () => {}),
    awaitModalSubmit: vi.fn(async () => { if (opts.submit === null) throw new Error('time'); return sub; }),
  };
  return { i, message, sub, run: (cmd: { execute: (x: never) => unknown }) => cmd.execute(i as never) };
}

recordCharacterPost(db, { messageId: 'p1', userId: 'writer', channelId: 'c1', at: 0 });

describe('Who posted this?', () => {
  it('names the player behind a character post, privately and without a ping', async () => {
    const f = fake({ messageId: 'p1', userId: 'someone' });
    await f.run(whoPosted);
    expect(f.i.editReply).toHaveBeenCalledWith({ content: '<@writer>, as **Vael \\*Corr\\***.', allowedMentions: { parse: [] } });
  });

  it('says so for any other message', async () => {
    const f = fake({ messageId: 'nope' });
    await f.run(whoPosted);
    expect(f.i.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/isn't a character post/) }));
  });
});

describe('posts older than the 180-day record', () => {
  it("say so to anyone who asks, and a moderator can still delete them", async () => {
    const who = fake({ messageId: 'old1', ownWebhook: true });
    await who.run(whoPosted);
    expect(who.i.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/more than 180 days old/) }));
    const player = fake({ messageId: 'old1', ownWebhook: true, userId: 'someone' });
    await player.run(deletePost);
    expect(player.i.editReply).toHaveBeenCalledWith({ content: expect.stringMatching(/Only its author/) });
    const mod = fake({ messageId: 'old1', ownWebhook: true, manage: true });
    await mod.run(deletePost);
    expect(mod.i.editReply).toHaveBeenCalledWith({ content: 'Deleted.' });
  });
});

describe('Delete character post', () => {
  it('lets only the author or a moderator delete it, through the webhook, and forgets it', async () => {
    recordCharacterPost(db, { messageId: 'p2', userId: 'writer', channelId: 't1', at: 0 });
    const stranger = fake({ messageId: 'p2', userId: 'stranger' });
    await stranger.run(deletePost);
    expect(stranger.i.editReply).toHaveBeenCalledWith({ content: expect.stringMatching(/Only its author/) });
    expect(findCharacterPost(db, 'p2')).toBeDefined();

    const mod = fake({ messageId: 'p2', userId: 'mod', manage: true, threadId: 't1' });
    await mod.run(deletePost);
    expect(hook.deleteMessage).toHaveBeenCalledWith('p2', 't1');
    expect(mod.i.editReply).toHaveBeenCalledWith({ content: 'Deleted.' });
    expect(findCharacterPost(db, 'p2')).toBeUndefined();
  });

  it("falls back to the bot's own delete if the webhook can't", async () => {
    recordCharacterPost(db, { messageId: 'p3', userId: 'writer', channelId: 'c1', at: 0 });
    hook.deleteMessage.mockRejectedValueOnce(new Error('gone'));
    const f = fake({ messageId: 'p3' });
    await f.run(deletePost);
    expect(f.message.delete).toHaveBeenCalled();
    expect(findCharacterPost(db, 'p3')).toBeUndefined();
  });
});

describe('Edit character post', () => {
  it('is for its author only, answered at once (no form)', async () => {
    const f = fake({ messageId: 'p1', userId: 'stranger' });
    await f.run(editPost);
    expect(f.i.reply).toHaveBeenCalledWith({ content: 'Only its author can edit a character post.', flags: MessageFlags.Ephemeral });
    expect(f.i.showModal).not.toHaveBeenCalled();
  });

  it('opens a form without the reply line, checks the edit, and puts the reply line back', async () => {
    const header = '-# ↪ replying to Mira: https://x';
    const f = fake({ messageId: 'p1', content: `${header}\nOld words.`, submit: 'New words.' });
    await f.run(editPost);
    const modal = f.i.showModal.mock.calls[0][0] as { toJSON(): { components: { components: { value?: string; max_length?: number }[] }[] } };
    const input = modal.toJSON().components[0].components[0];
    expect(input.value).toBe('Old words.');
    expect(input.max_length).toBe(2000 - header.length - 1);
    expect(hook.editMessage).toHaveBeenCalledWith('p1', { content: `${header}\nNew words.`, threadId: undefined });
    expect(f.sub.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(f.sub.editReply).toHaveBeenCalledWith({ content: 'Edited.' });
  });

  it('refuses an edit that fails the checks, changing nothing', async () => {
    hook.editMessage.mockClear();
    const f = fake({ messageId: 'p1', submit: '   ' });
    await f.run(editPost);
    expect(hook.editMessage).not.toHaveBeenCalled();
    expect(f.sub.reply).toHaveBeenCalledWith({ content: expect.stringMatching(/needs some text/), flags: MessageFlags.Ephemeral });
  });
});
