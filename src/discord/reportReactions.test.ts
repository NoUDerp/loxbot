import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit, recordAudit } from '../db/repositories/aiAudit.js';
import { markFolded, newestSceneRows, recordSceneLine } from '../db/repositories/sceneLines.js';
import { getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept } from '../db/repositories/storyNotes.js';
import { setModFeedChannelId } from '../db/repositories/config.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { handleReportReaction } = await import('./reportReactions.js');

function fakeReaction(opts: { emoji?: string; authorId?: string; content?: string; embeds?: { description?: string | null; footer?: { text: string } | null }[]; messageId?: string; webhookId?: string; applicationId?: string }) {
  const feedSends: unknown[] = [];
  const removed: string[] = [];
  const feed = { type: 0, send: vi.fn(async (p: unknown) => { feedSends.push(p); }) };
  const client = { user: { id: 'bot' }, application: { id: 'app' }, channels: { fetch: vi.fn(async () => feed) } };
  const reaction = {
    partial: false,
    client,
    emoji: { name: opts.emoji ?? '🚩' },
    users: { remove: vi.fn(async (id: string) => { removed.push(id); }) },
    message: {
      partial: false, guildId: 'g1', channelId: 'c1', id: opts.messageId ?? 'm1', url: 'https://discord.com/channels/g1/c1/m1',
      webhookId: opts.webhookId ?? null, applicationId: opts.applicationId ?? null, author: { id: opts.authorId ?? 'bot' }, content: opts.content ?? '**The Curious** · *Vael slips in.*', embeds: opts.embeds ?? [],
    },
  };
  return { reaction: reaction as never, feedSends, removed };
}
const reporter = (id = 'u1') => ({ id, bot: false }) as never;

describe('handleReportReaction', () => {
  it('takes a reported narration line out of the scene so far (2026-12-19)', async () => {
    const now = Date.now();
    recordSceneLine(db, { channelId: 'c1', messageId: 'scene-r1', text: 'Vael slips in.', at: now });
    recordSceneLine(db, { channelId: 'c1', messageId: 'scene-r2', text: 'Vael sits.', at: now });
    const { reaction } = fakeReaction({ messageId: 'scene-r1' });
    await handleReportReaction(reaction, reporter('scene-reporter'));
    expect(newestSceneRows(db, 'c1', 8).map((r) => r.text)).toEqual(['Vael sits.']);
  });

  it("a reported line that was folded clears its place's notes and world line; one not folded leaves them (story memory, 2026-12-27)", async () => {
    const now = Date.now();
    recordSceneLine(db, { channelId: 'c-notes', messageId: 'folded-1', text: 'Kes waves.', at: now });
    recordSceneLine(db, { channelId: 'c-notes', messageId: 'fresh-1', text: 'Kes sits.', at: now });
    markFolded(db, newestSceneRows(db, 'c-notes', 2).map((r) => r.id));
    saveStoryNotes(db, 'c-notes', ['Kes waved.'], 'ai', now);
    setWorldEvent(db, 'c-notes', 'Kes waved at the docks.', now);
    recordSceneLine(db, { channelId: 'c-notes', messageId: 'fresh-2', text: 'Kes stands.', at: now });
    await handleReportReaction(fakeReaction({ messageId: 'fresh-2' }).reaction, reporter('notes-reporter'));
    expect(getStoryNotes(db, 'c-notes')?.notes).toEqual(['Kes waved.']);
    await handleReportReaction(fakeReaction({ messageId: 'folded-1' }).reaction, reporter('notes-reporter'));
    expect([getStoryNotes(db, 'c-notes'), worldEventsExcept(db, 'x')]).toEqual([null, []]);
    // The next fold builds from the lines left (review): they are unfolded again.
    expect(newestSceneRows(db, 'c-notes', 5).map((r) => [r.text, r.folded])).toEqual([['Kes sits.', false]]);
  });

  it("forgets a reported line even past the reporter's hourly report limit (review, 2026-12-19)", async () => {
    const now = Date.now();
    for (let i = 0; i < 7; i++) recordSceneLine(db, { channelId: 'c-quota', messageId: `q${i}`, text: `Line ${i}.`, at: now });
    for (let i = 0; i < 7; i++) {
      const { reaction } = fakeReaction({ messageId: `q${i}` });
      await handleReportReaction(reaction, reporter('quota-reporter'));
    }
    expect(newestSceneRows(db, 'c-quota', 8).map((r) => r.text)).toEqual([]);
  });

  it('logs a 🚩 on a bot message to the mod-feed and the audit, without quoting it, and removes the 🚩', async () => {
    setModFeedChannelId(db, 'feed');
    recordAudit(db, { at: Date.now(), kind: 'narration', output: 'Vael slips in.', outcome: 'posted' });
    const { reaction, feedSends, removed } = fakeReaction({});
    await handleReportReaction(reaction, reporter());
    expect(removed).toEqual(['u1']);
    const sent = feedSends[0] as { content: string; allowedMentions: unknown };
    expect(sent.content).toContain('AI-written');
    expect(sent.content).toContain('https://discord.com/channels/g1/c1/m1');
    expect(sent.content).not.toContain('slips in');
    expect(sent.allowedMentions).toEqual({ parse: [] });
    expect(listAudit(db)[0]).toMatchObject({ kind: 'report', outcome: 'reported', user_id: 'u1', message_id: 'm1' });
  });

  it('knows an AI-written narration card (2026-12-17): the line is in the embed, not the content', async () => {
    setModFeedChannelId(db, 'feed');
    recordAudit(db, { at: Date.now(), kind: 'narration', output: 'Vael slips in, rain on her coat.', outcome: 'posted' });
    const { reaction, feedSends } = fakeReaction({ messageId: 'm-card', content: '', embeds: [{ description: '*Vael slips in, rain on her coat.*', footer: null }] });
    await handleReportReaction(reaction, reporter('u-card'));
    expect((feedSends[0] as { content: string }).content).toContain('AI-written');
    expect(listAudit(db)[0]).toMatchObject({ kind: 'report' });
    expect(JSON.parse(listAudit(db)[0]!.verdict ?? '{}')).toMatchObject({ aiWritten: true });
  });

  it("knows a /do card by its line, with the result in the card's footer", async () => {
    setModFeedChannelId(db, 'feed');
    recordAudit(db, { at: Date.now(), kind: 'do', output: 'Vael bests the Gravewolf in three quick strikes.', outcome: 'posted' });
    const { reaction, feedSends } = fakeReaction({
      messageId: 'm-do', content: '', embeds: [{ description: 'Vael bests the Gravewolf in three quick strikes.', footer: { text: 'Victory · Loot: 2× hide.' } }],
    });
    await handleReportReaction(reaction, reporter('u-do'));
    expect((feedSends[0] as { content: string }).content).toContain('AI-written');
  });

  it('counts one report per person per message', async () => {
    const { reaction, feedSends } = fakeReaction({});
    await handleReportReaction(reaction, reporter());
    expect(feedSends).toHaveLength(0);
  });

  it('ignores other emoji and messages the bot did not write', async () => {
    const a = fakeReaction({ emoji: '👍', messageId: 'm2' });
    await handleReportReaction(a.reaction, reporter());
    const b = fakeReaction({ authorId: 'someone', messageId: 'm3' });
    await handleReportReaction(b.reaction, reporter());
    expect(a.feedSends).toHaveLength(0);
    expect(b.feedSends).toHaveLength(0);
    expect(a.removed).toHaveLength(0);
  });

  it('limits each reporter to five reports an hour', async () => {
    let sent = 0;
    for (let i = 0; i < 7; i++) {
      const r = fakeReaction({ messageId: `x${i}` });
      await handleReportReaction(r.reaction, reporter('u9'));
      sent += r.feedSends.length;
    }
    expect(sent).toBe(5);
  });
});

describe('reporting a character post', () => {
  it("reports the player who wrote it, never the webhook; another webhook's message is ignored", async () => {
    const { recordCharacterPost } = await import('../db/repositories/characterPosts.js');
    setModFeedChannelId(db, 'feed');
    recordCharacterPost(db, { messageId: 'cp1', userId: 'writer', channelId: 'c1', at: 0 });
    const r = fakeReaction({ authorId: 'hook1', webhookId: 'hook1', messageId: 'cp1' });
    await handleReportReaction(r.reaction, reporter('u7'), 1_000);
    expect(r.removed).toEqual(['u7']);
    expect(JSON.stringify(r.feedSends)).toContain('reported a **character post** by <@writer>');
    const other = fakeReaction({ authorId: 'hook2', webhookId: 'hook2', messageId: 'not-ours' });
    await handleReportReaction(other.reaction, reporter('u8'), 1_000);
    expect(other.removed).toEqual([]);
    expect(other.feedSends).toEqual([]);
  });
});

describe('reporting a character post past its record', () => {
  it("still reaches the mods, saying its author is no longer kept", async () => {
    setModFeedChannelId(db, 'feed');
    const r = fakeReaction({ authorId: 'hook1', webhookId: 'hook1', applicationId: 'app', messageId: 'ancient' });
    await handleReportReaction(r.reaction, reporter('u10'), 2_000);
    expect(r.removed).toEqual(['u10']);
    expect(JSON.stringify(r.feedSends)).toContain('a **character post** (over 180 days old: its author is no longer kept)');
  });
});
