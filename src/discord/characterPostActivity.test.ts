import Database from 'better-sqlite3';
import { MessageReferenceType, MessageType, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { currentRoom, enterRoomPresence } from '../world/roomPresence.js';
import { setCharacterPostsEnabled } from '../db/repositories/config.js';
import { getFamiliarity, noteActivity } from '../world/familiarity.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { handleCharacterPost } = await import('./characterPostFlow.js');

const NOW = Date.UTC(2026, 11, 17, 12);
function world() {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'dock', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u2', name: 'Den' });
  setCharacterPostsEnabled(db, false); // nothing is reposted: this is about the counting
}

function message(content: string, channelId = 'dock', parentId: string | null = null, over: Record<string, unknown> = {}): Message {
  return {
    inGuild: () => true, guildId: 'g1', author: { id: 'u1', bot: false }, webhookId: null, system: false, type: MessageType.Default,
    channelId, channel: parentId ? { isThread: () => true, parentId } : { isThread: () => false }, content, stickers: { size: 0 }, poll: null,
    attachments: Object.assign(new Map(), { reduce: <T>(_f: unknown, init: T) => init }), reference: null, flags: { has: () => false }, ...over,
  } as unknown as Message;
}

describe('time together from messages (2026-12-17)', () => {
  it('an in-character line in a place counts, whether or not it is reposted (here the server has character posts off)', async () => {
    world();
    noteActivity(db, 'u2', { channelId: 'dock', locationId: 'dock' }, NOW - 60_000);
    expect(await handleCharacterPost(message('Hello there.'), NOW)).toBe('left as typed');
    expect([getFamiliarity(db, 'u1', 'u2'), getFamiliarity(db, 'u2', 'u1')]).toEqual([3, 3]);
  });

  it('an out-of-character line does not, nor a line in a room when the other spoke in the channel', async () => {
    world();
    noteActivity(db, 'u2', { channelId: 'dock', locationId: 'dock' }, NOW - 60_000);
    await handleCharacterPost(message('(( brb'), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
    await handleCharacterPost(message('Hello?', 'den', 'dock'), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
    enterRoomPresence(db, 'u2', 'den', NOW); // the owner, in the room (2026-12-20)
    noteActivity(db, 'u2', { channelId: 'den', locationId: 'dock' }, NOW);
    await handleCharacterPost(message('There you are.', 'den', 'dock'), NOW + 1);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(3);
  });

  it("a pin notice or a forward isn't someone writing (review)", async () => {
    world();
    noteActivity(db, 'u2', { channelId: 'dock', locationId: 'dock' }, NOW - 60_000);
    await handleCharacterPost(message('', 'dock', null, { type: MessageType.ChannelPinnedMessage, system: true }), NOW);
    await handleCharacterPost(message('', 'dock', null, { reference: { type: MessageReferenceType.Forward } }), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
  });
});

describe('where a character is: where they last wrote in character (2026-12-20)', () => {
  it("a line in a room's thread puts them in it; a line in the place's channel takes them out; out-of-character lines don't count", async () => {
    world();
    addRoomKey(db, 'den', 'u1');
    await handleCharacterPost(message('Knock knock.', 'den', 'dock'), NOW);
    expect(currentRoom(db, 'u1')?.thread_id).toBe('den');
    await handleCharacterPost(message('(( brb', 'dock'), NOW + 1);
    expect(currentRoom(db, 'u1')?.thread_id).toBe('den');
    await handleCharacterPost(message('Back in the hall.', 'dock'), NOW + 2);
    expect(currentRoom(db, 'u1')).toBeNull();
  });
});

describe('time together stays in its area (review, 2026-12-20)', () => {
  it("someone who went into a room since doesn't count as together with those in the place's channel, nor the reverse", async () => {
    world();
    addRoomKey(db, 'den', 'u1');
    noteActivity(db, 'u2', { channelId: 'dock', locationId: 'dock' }, NOW - 60_000);
    enterRoomPresence(db, 'u2', 'den', NOW - 30_000); // Vael stepped into her room
    await handleCharacterPost(message('Anyone about?', 'dock'), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
    // Derpy goes in, and Vael is there: together.
    noteActivity(db, 'u2', { channelId: 'den', locationId: 'dock' }, NOW);
    await handleCharacterPost(message('Knock knock.', 'den', 'dock'), NOW + 1);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(3);
  });

  it('a failure noting where they are never stops the post being handled', async () => {
    world();
    db.exec('DROP TABLE room_presence');
    await expect(handleCharacterPost(message('Hello there.'), NOW)).resolves.toBe('left as typed');
  });
});
