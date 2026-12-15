import Database from 'better-sqlite3';
import { Collection, MessageFlags, MessageType } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { setCharacterPostsEnabled } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setCharacterProfile, setPostAsCharacter } from '../db/repositories/players.js';
import { createRoom } from '../db/repositories/rooms.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const feed: string[] = [];
vi.mock('./aiIdentity.js', () => ({ postModFeed: vi.fn(async (_c: unknown, _db: unknown, line: string) => { feed.push(line); }) }));
const { handleCharacterPost } = await import('./characterPostFlow.js');

upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'Dock', now: 0 });
upsertLocation(db, { id: 'bar', planet: 'retaw', place: 'bar', name: 'Bar', now: 0 });
createPlayer(db, { userId: 'u1', characterName: 'Vael Corr', species: 'human', locationId: 'dock', now: 0 });
setPostAsCharacter(db, 'u1', true);
setCharacterPostsEnabled(db, true);
setCharacterProfile(db, 'u1', { portraitUrl: 'https://img.example/vael.png' });
createRoom(db, { threadId: 't1', locationId: 'dock', ownerId: 'u1', name: 'Cabin' });

const NOW = Date.UTC(2026, 11, 15);
let n = 0;

/** A location channel with this bot's webhook, recording what it is asked to do. */
function place(id: string, opts: { perms?: boolean } = {}) {
  const sent: Record<string, unknown>[] = [];
  const hook = {
    applicationId: 'app', token: 'tok', isIncoming: () => true,
    send: vi.fn(async (o: Record<string, unknown>) => { sent.push(o); return { id: `post-${++n}` }; }),
    editMessage: vi.fn(), deleteMessage: vi.fn(async () => {}),
  };
  const channel = {
    id, isTextBased: () => true, isThread: () => false,
    permissionsFor: () => ({ has: () => opts.perms !== false }),
    fetchWebhooks: async () => new Collection([['h', hook]]),
    createWebhook: async () => hook,
  };
  return { channel, hook, sent };
}

function message(where: ReturnType<typeof place>, over: {
  guildId?: string; content?: string; thread?: string; canEmbed?: boolean; reply?: { name: string; url: string } | null;
} = {}) {
  const inThread = !!over.thread;
  const m = {
    id: `orig-${++n}`, guildId: over.guildId ?? 'g1', inGuild: () => true, author: { id: 'u1', bot: false, displayAvatarURL: () => 'https://cdn/user.png' },
    webhookId: null, system: false, type: over.reply ? MessageType.Reply : MessageType.Default,
    channelId: over.thread ?? where.channel.id,
    channel: { isThread: () => inThread, parentId: inThread ? where.channel.id : null, permissionsFor: () => ({ has: () => over.canEmbed !== false }) },
    content: over.content ?? 'Hello there.', stickers: { size: 0 }, poll: null, attachments: new Collection(),
    reference: over.reply ? { messageId: 'target' } : null, flags: { has: () => false },
    member: { displayAvatarURL: () => 'https://cdn/member.png' },
    guild: { channels: { cache: new Map([[where.channel.id, where.channel]]) }, members: { me: {} } },
    client: { application: { id: 'app' } },
    delete: vi.fn(async () => {}),
    fetchReference: vi.fn(async () => (over.reply ? { webhookId: null, member: { displayName: over.reply.name }, author: { displayName: over.reply.name }, url: over.reply.url } : null)),
  };
  return m;
}
const handle = (m: ReturnType<typeof message>) => handleCharacterPost(m as never, NOW);
/** One dock for all: the module keeps each channel's webhook once found. */
const DOCK = place('dock');
const dockFresh = () => { DOCK.sent.length = 0; return DOCK; };

describe('handleCharacterPost', () => {
  it("reposts as the character with their portrait, records it, then deletes the original", async () => {
    const dock = dockFresh();
    const m = message(dock);
    expect(await handle(m)).toBe('reposted');
    expect(dock.sent).toEqual([{ content: 'Hello there.', username: 'Vael Corr', avatarURL: 'https://img.example/vael.png', files: [], allowedMentions: { parse: [] } }]);
    expect(m.delete).toHaveBeenCalled();
    expect(findCharacterPost(db, `post-${n}`)).toMatchObject({ userId: 'u1', channelId: 'dock', at: NOW });
  });

  it('posts into the room thread through the parent channel', async () => {
    const dock = dockFresh();
    expect(await handle(message(dock, { thread: 't1' }))).toBe('reposted');
    expect(dock.sent[0]).toMatchObject({ threadId: 't1' });
  });

  it("puts a reply's line first, and leaves it as typed if that makes it too long", async () => {
    const dock = dockFresh();
    expect(await handle(message(dock, { reply: { name: 'Mira *Tal*', url: 'https://discord.com/channels/g1/dock/target' } }))).toBe('reposted');
    expect(dock.sent[0].content).toBe('-# ↪ replying to Mira \\*Tal\\*: https://discord.com/channels/g1/dock/target\nHello there.');
    const long = message(dock, { content: 'x'.repeat(1990), reply: { name: 'Mira', url: 'https://discord.com/channels/g1/dock/target' } });
    expect(await handle(long)).toBe('left as typed');
    expect(long.delete).not.toHaveBeenCalled();
  });

  it("suppresses embeds when the player can't embed links there", async () => {
    const dock = dockFresh();
    await handle(message(dock, { canEmbed: false, content: 'see https://example.com' }));
    expect(dock.sent[0]).toMatchObject({ flags: MessageFlags.SuppressEmbeds });
  });

  it('without the permissions, leaves messages as typed and tells the mod-feed once', async () => {
    const dock = place('dock', { perms: false });
    feed.length = 0;
    const a = message(dock, { guildId: 'g-perm' });
    expect(await handle(a)).toBe('left as typed');
    expect(await handle(message(dock, { guildId: 'g-perm' }))).toBe('left as typed');
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatch(/Manage Webhooks.*Manage Messages/);
    expect(a.delete).not.toHaveBeenCalled();
    expect(dock.sent).toEqual([]);
  });

  it('leaves alone what the decision refuses (here: the character is elsewhere)', async () => {
    const bar = place('bar');
    const m = message(bar);
    expect(await handle(m)).toBe('left as typed');
    expect(bar.sent).toEqual([]);
  });
});
