import Database from 'better-sqlite3';
import { MessageFlags } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
const edit = (await import('./edit.js')).default;

const post = (id: string, content: string) => ({ id, channelId: 'c1', content, attachments: { size: 0 }, inGuild: () => true });

function fake(opts: { messages: Record<string, ReturnType<typeof post>>; submit?: string; channelId?: string; fail?: Record<string, unknown>; content?: boolean }) {
  const sub = { fields: { getTextInputValue: () => opts.submit ?? '' }, reply: vi.fn(async () => {}), deferReply: vi.fn(async () => {}), editReply: vi.fn(async () => {}) };
  const fetch = vi.fn(async (id: string) => { if (opts.fail?.[id]) throw opts.fail[id]; const m = opts.messages[id]; if (!m) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); return m; });
  const i = {
    guildId: 'g1', id: 'i1', user: { id: 'writer' }, channelId: opts.channelId ?? 'c1', channel: { messages: { fetch } },
    client: { options: { intents: { has: () => opts.content !== false } } },
    reply: vi.fn(async () => {}), showModal: vi.fn(async () => {}), awaitModalSubmit: vi.fn(async () => sub),
  };
  return { i, sub, fetch, run: () => edit.execute(i as never) };
}
const shown = (i: { showModal: { mock: { calls: unknown[][] } } }) =>
  (i.showModal.mock.calls[0]![0] as { toJSON(): { components: { components: { value?: string }[] }[] } }).toJSON().components[0]!.components[0]!.value;

beforeEach(() => {
  db.exec('DELETE FROM character_posts');
  hook.editMessage.mockClear();
});

describe('/edit — your latest character post here (2026-12-17)', () => {
  it('is not deferred: its first reply is the form', () => {
    expect(edit.data.name).toBe('edit');
    expect(edit.defer).toBe(false);
  });

  it('opens the same form, prefilled with the latest post in this channel, and edits it through the webhook', async () => {
    recordCharacterPost(db, { messageId: 'old', userId: 'writer', channelId: 'c1', at: 1 });
    recordCharacterPost(db, { messageId: 'new', userId: 'writer', channelId: 'c1', at: 2 });
    recordCharacterPost(db, { messageId: 'elsewhere', userId: 'writer', channelId: 'c2', at: 3 });
    const f = fake({ messages: { old: post('old', 'First.'), new: post('new', 'Teh typo.') }, submit: 'The typo.' });
    await f.run();
    expect(shown(f.i)).toBe('Teh typo.');
    expect(hook.editMessage).toHaveBeenCalledWith('new', { content: 'The typo.', threadId: undefined });
    expect(f.sub.editReply).toHaveBeenCalledWith({ content: 'Edited.' });
  });

  it("an edited post's line in the narrator's memory takes the new text, and is screened again (story memory, review)", async () => {
    const { newestSceneRows, recordSceneLine, setScreened } = await import('../db/repositories/sceneLines.js');
    recordCharacterPost(db, { messageId: 'mem', userId: 'writer', channelId: 'c1', at: 5 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'mem', text: 'Marrow: Teh typo.', at: 5, kind: 'player', authorId: 'writer' });
    setScreened(db, newestSceneRows(db, 'c1', 1)[0].id, 'ok');
    await fake({ messages: { mem: post('mem', 'Teh typo.') }, submit: 'The typo.' }).run();
    expect(newestSceneRows(db, 'c1', 1)[0]).toMatchObject({ text: 'Marrow: The typo.', screened: null });
  });

  it('says so when there is nothing of yours here to edit', async () => {
    recordCharacterPost(db, { messageId: 'theirs', userId: 'someone', channelId: 'c1', at: 1 });
    const f = fake({ messages: {} });
    await f.run();
    expect(f.i.reply).toHaveBeenCalledWith({ content: "You have no character post in this channel to edit. To edit an older one, right-click or long-press it → **Apps** → **Edit character post**.", flags: MessageFlags.Ephemeral });
    expect(f.i.showModal).not.toHaveBeenCalled();
  });

  it('a post deleted while the bot was away is forgotten, and the one before it is edited', async () => {
    recordCharacterPost(db, { messageId: 'kept', userId: 'writer', channelId: 'c1', at: 1 });
    recordCharacterPost(db, { messageId: 'gone', userId: 'writer', channelId: 'c1', at: 2 });
    const f = fake({ messages: { kept: post('kept', 'Still here.') } });
    await f.run();
    expect(findCharacterPost(db, 'gone')).toBeUndefined();
    expect(shown(f.i)).toBe('Still here.');
  });

  it("keeps the record when Discord fails for another reason (no access, an outage), and says so (review, 2026-12-17)", async () => {
    recordCharacterPost(db, { messageId: 'kept', userId: 'writer', channelId: 'c1', at: 1 });
    recordCharacterPost(db, { messageId: 'latest', userId: 'writer', channelId: 'c1', at: 2 });
    const f = fake({ messages: { kept: post('kept', 'Older.') }, fail: { latest: Object.assign(new Error('Missing Access'), { code: 50001 }) } });
    await f.run();
    expect(findCharacterPost(db, 'latest')).toBeDefined();
    expect(f.i.showModal).not.toHaveBeenCalled(); // not the older post instead
    expect(f.i.reply).toHaveBeenCalledWith({ content: "I can't open your latest post right now. To edit it, right-click or long-press it → **Apps** → **Edit character post**.", flags: MessageFlags.Ephemeral });
  });

  it('asks Discord for its latest posts all at once, so the form opens in time', async () => {
    for (const [n, id] of ['a', 'b', 'c'].entries()) recordCharacterPost(db, { messageId: id, userId: 'writer', channelId: 'c1', at: n });
    const f = fake({ messages: { a: post('a', 'A.') } });
    let open = 0;
    let most = 0;
    const inner = f.fetch.getMockImplementation()!;
    f.fetch.mockImplementation(async (id: string) => { open++; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 5)); open--; return inner(id); });
    await f.run();
    expect(most).toBe(3);
    expect(shown(f.i)).toBe('A.');
  });

  it("without the text of messages, it points to the menu instead of opening an empty form", async () => {
    recordCharacterPost(db, { messageId: 'p', userId: 'writer', channelId: 'c1', at: 1 });
    const f = fake({ messages: { p: post('p', 'Text.') }, content: false });
    await f.run();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.i.showModal).not.toHaveBeenCalled();
    expect(f.i.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('Edit character post') }));
  });
});
