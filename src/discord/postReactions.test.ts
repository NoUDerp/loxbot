import Database from 'better-sqlite3';
import { PermissionFlagsBits } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { findCharacterPost, recordCharacterPost } from '../db/repositories/characterPosts.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const hook = { send: vi.fn(), editMessage: vi.fn(async () => {}), deleteMessage: vi.fn(async () => {}) };
vi.mock('./characterPostFlow.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./characterPostFlow.js')>()),
  hookForPost: async () => hook,
  postPlace: (m: { channelId: string; threadId?: string }) => ({ channelId: m.channelId, ...(m.threadId ? { threadId: m.threadId } : {}) }),
}));
const { DELETE_EMOJI, handleDeleteReaction } = await import('./postReactions.js');

function fakeReaction(opts: { messageId: string; emoji?: string; mods?: string[]; ownWebhook?: boolean; webhookId?: string; threadId?: string; partial?: boolean }) {
  const mods = opts.mods ?? [];
  const message = {
    partial: false, guildId: 'g1', channelId: 'c1', id: opts.messageId, threadId: opts.threadId,
    webhookId: opts.ownWebhook === false ? null : opts.webhookId ?? 'hook', applicationId: opts.ownWebhook === false ? null : 'app',
    inGuild: () => true, delete: vi.fn(async () => {}), fetch: vi.fn(async () => message),
    guild: { members: { fetch: vi.fn(async (id: string) => ({ permissionsIn: () => ({ has: (p: bigint) => mods.includes(id) && p === PermissionFlagsBits.ManageMessages }) })) } },
    channel: {},
  };
  const reaction = {
    partial: !!opts.partial, fetch: vi.fn(async () => reaction),
    client: { user: { id: 'bot' }, application: { id: 'app' } },
    emoji: { name: opts.emoji ?? '❌' },
    message,
  };
  return { reaction: reaction as never, message };
}
const by = (id: string, bot = false) => ({ id, bot }) as never;

beforeEach(() => {
  hook.deleteMessage.mockClear();
  recordCharacterPost(db, { messageId: 'p1', userId: 'writer', channelId: 'c1', at: 0 });
});

describe('❌ on a character post (2026-12-17)', () => {
  it('its author deletes it, through the webhook, and its record goes', async () => {
    expect(DELETE_EMOJI).toBe('❌');
    const { reaction, message } = fakeReaction({ messageId: 'p1', threadId: 't1' });
    await handleDeleteReaction(reaction, by('writer'));
    expect(hook.deleteMessage).toHaveBeenCalledWith('p1', 't1');
    expect(message.delete).not.toHaveBeenCalled();
    expect(findCharacterPost(db, 'p1')).toBeUndefined();
  });

  it("anyone else's ❌ is just a reaction, a moderator's too (they have the menu); and past the 180-day record, nobody's", async () => {
    const stranger = fakeReaction({ messageId: 'p1' });
    await handleDeleteReaction(stranger.reaction, by('stranger'));
    const mod = fakeReaction({ messageId: 'p1', mods: ['mod'] });
    await handleDeleteReaction(mod.reaction, by('mod'));
    const old = fakeReaction({ messageId: 'old1', mods: ['mod'] });
    await handleDeleteReaction(old.reaction, by('writer'));
    await handleDeleteReaction(old.reaction, by('mod'));
    expect(hook.deleteMessage).not.toHaveBeenCalled();
    expect([stranger, mod, old].some((r) => r.message.delete.mock.calls.length)).toBe(false);
    expect(findCharacterPost(db, 'p1')).toBeDefined();
  });

  it("falls back to the bot's own delete if the webhook can't", async () => {
    hook.deleteMessage.mockRejectedValueOnce(new Error('gone'));
    const { reaction, message } = fakeReaction({ messageId: 'p1' });
    await handleDeleteReaction(reaction, by('writer'));
    expect(message.delete).toHaveBeenCalled();
    expect(findCharacterPost(db, 'p1')).toBeUndefined();
  });

  it('reads ❌ with its variation selector too, and a reaction on an uncached message', async () => {
    const { reaction } = fakeReaction({ messageId: 'p1', emoji: '❌\uFE0F', partial: true });
    await handleDeleteReaction(reaction, by('writer'));
    expect((reaction as unknown as { fetch: () => void }).fetch).toHaveBeenCalled();
    expect(hook.deleteMessage).toHaveBeenCalled();
  });

  it('ignores other emoji, bots, and messages that are not character posts', async () => {
    await handleDeleteReaction(fakeReaction({ messageId: 'p1', emoji: '👍' }).reaction, by('writer'));
    await handleDeleteReaction(fakeReaction({ messageId: 'p1' }).reaction, by('writer', true));
    // Not a webhook message, whatever the record says: never this bot's to delete.
    const plain = fakeReaction({ messageId: 'p1', ownWebhook: false });
    await handleDeleteReaction(plain.reaction, by('writer'));
    expect(plain.message.delete).not.toHaveBeenCalled();
    // A command's public reply carries the app's own id as its webhook id: not a post (review, 2026-12-17).
    const reply = fakeReaction({ messageId: 'p1', webhookId: 'app' });
    await handleDeleteReaction(reply.reaction, by('writer'));
    expect(reply.message.delete).not.toHaveBeenCalled();
    expect(hook.deleteMessage).not.toHaveBeenCalled();
    expect(findCharacterPost(db, 'p1')).toBeDefined();
  });
});
