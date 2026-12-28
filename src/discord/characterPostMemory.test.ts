import Database from 'better-sqlite3';
import { Collection, MessageType } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setCharacterPostsEnabled } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPostAsCharacter } from '../db/repositories/players.js';
import { createRoom } from '../db/repositories/rooms.js';
import { newestSceneRows } from '../db/repositories/sceneLines.js';
import { setAiBlocked, setNarrationEnabled, setSceneLineCount } from '../ai/narration.js';
import { enterRoomPresence } from '../world/roomPresence.js';

/** Story memory (2026-12-27): a player's post reposted as their character is part of the scene. */
const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
vi.mock('./aiIdentity.js', () => ({ postModFeed: vi.fn(async () => {}) }));
const folds: string[] = [];
vi.mock('../ai/storyFold.js', () => ({ foldLater: (_db: unknown, channelId: string) => { folds.push(channelId); } }));
const { handleCharacterPost } = await import('./characterPostFlow.js');
const messageDelete = (await import('../events/messageDelete.js')).default;

upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'Dock', now: 0 });
createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
setPostAsCharacter(db, 'u1', true);
setCharacterPostsEnabled(db, true);
setNarrationEnabled(db, true);
createRoom(db, { threadId: 't1', locationId: 'dock', ownerId: 'u1', name: 'Cabin' });

let n = 0;
const sent: string[] = [];
const hook = {
  applicationId: 'app', token: 'tok', isIncoming: () => true,
  send: vi.fn(async () => { const id = `post-${++n}`; sent.push(id); return { id }; }),
  editMessage: vi.fn(), deleteMessage: vi.fn(async () => {}),
};
const channel = {
  id: 'dock', isTextBased: () => true, isThread: () => false, permissionsFor: () => ({ has: () => true }),
  fetchWebhooks: async () => new Collection([['h', hook]]), createWebhook: async () => hook,
};
function message(content = 'Anyone seen the courier?', thread?: string, cleanContent?: string) {
  return {
    id: `orig-${++n}`, guildId: 'g1', inGuild: () => true, author: { id: 'u1', bot: false, displayAvatarURL: () => 'https://cdn/u.png' },
    webhookId: null, system: false, type: MessageType.Default, channelId: thread ?? 'dock',
    channel: { isThread: () => !!thread, parentId: thread ? 'dock' : null, permissionsFor: () => ({ has: () => true }) },
    content, cleanContent: cleanContent ?? content, stickers: { size: 0 }, poll: null, attachments: new Collection(), reference: null, flags: { has: () => false },
    member: { displayAvatarURL: () => 'https://cdn/m.png' },
    guild: { channels: { cache: new Map([['dock', channel]]) }, members: { me: {} } },
    client: { application: { id: 'app' } }, delete: vi.fn(async () => {}), fetchReference: vi.fn(async () => null),
  };
}
const NOW = Date.UTC(2026, 11, 28);
const handle = (m: ReturnType<typeof message>) => handleCharacterPost(m as never, NOW);
const lines = (where = 'dock') => newestSceneRows(db, where, 50);
const clear = () => db.prepare('DELETE FROM scene_lines').run();

describe("remembering a player's reposted post", () => {
  it('a reposted post is remembered under the webhook message as "Name: text"; the original\'s deletion leaves it; the copy\'s deletion forgets it', async () => {
    clear();
    const m = message();
    expect(await handle(m)).toBe('reposted');
    const copy = sent.at(-1)!;
    expect(lines()).toMatchObject([{ text: 'Marrow: Anyone seen the courier?', kind: 'player', authorId: 'u1', at: NOW }]);
    expect(folds.at(-1)).toBe('dock'); // a fold is asked for after it
    messageDelete.execute({ id: m.id, guildId: 'g1' });
    expect(lines()).toHaveLength(1);
    messageDelete.execute({ id: copy, guildId: 'g1' });
    expect(lines()).toHaveLength(0);
  });

  it('a mention is remembered as the name Discord shows, not its code (review)', async () => {
    clear();
    expect(await handle(message('<@123> look at this <:wave:42>', undefined, '@Kes look at this :wave:'))).toBe('reposted');
    expect(lines().map((r) => r.text)).toEqual(['Marrow: @Kes look at this :wave:']);
  });

  it("a post in a private room's thread is remembered there", async () => {
    clear();
    enterRoomPresence(db, 'u1', 't1', NOW);
    expect(await handle(message('In the cabin.', 't1'))).toBe('reposted');
    expect([lines('t1').map((r) => r.text), lines('dock')]).toEqual([['Marrow: In the cabin.'], []]);
    db.prepare('DELETE FROM room_presence').run();
  });

  it('a post left as typed, from a player with Post as character off, or with character posts off, is not remembered', async () => {
    clear();
    await handle(message('(( out of character'));
    setPostAsCharacter(db, 'u1', false);
    await handle(message('Switch off.'));
    setPostAsCharacter(db, 'u1', true);
    setCharacterPostsEnabled(db, false);
    await handle(message('Server off.'));
    setCharacterPostsEnabled(db, true);
    expect(lines()).toEqual([]);
  });

  it("an AI-blocked player's post, or any post with scene-lines 0 or narration off, is not remembered", async () => {
    clear();
    setAiBlocked(db, 'u1', true);
    await handle(message('Blocked.'));
    setAiBlocked(db, 'u1', false);
    setSceneLineCount(db, 0);
    await handle(message('Count zero.'));
    setSceneLineCount(db, 12);
    setNarrationEnabled(db, false);
    await handle(message('Narration off.'));
    setNarrationEnabled(db, true);
    expect(lines()).toEqual([]);
    expect(await handle(message('Back on.'))).toBe('reposted');
    expect(lines().map((r) => r.text)).toEqual(['Marrow: Back on.']);
  });
});
