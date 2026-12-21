import Database from 'better-sqlite3';
import { MessageReferenceType, MessageType, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { currentRoom, enterRoomPresence } from '../world/roomPresence.js';
import { setCharacterPostsEnabled } from '../db/repositories/config.js';
import { getFamiliarity, TALK_GAIN } from '../world/familiarity.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { handleCharacterPost } = await import('./characterPostFlow.js');

const NOW = Date.UTC(2026, 11, 17, 12);
function world() {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'dock', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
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

describe('talking: your own messages (2026-12-21)', () => {
  it('an in-character line counts toward everyone in the area, whether or not they wrote or it is reposted (here character posts are off)', async () => {
    world();
    expect(await handleCharacterPost(message('Hello there.'), NOW)).toBe('left as typed');
    expect([getFamiliarity(db, 'u1', 'u2'), getFamiliarity(db, 'u2', 'u1')]).toEqual([TALK_GAIN, 0]);
  });

  it("an out-of-character line does not, nor a line in a room's thread the poster isn't in", async () => {
    world();
    await handleCharacterPost(message('(( brb'), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
    enterRoomPresence(db, 'u2', 'den', NOW); // the owner, in the room (2026-12-20)
    await handleCharacterPost(message('Hello?', 'den', 'dock'), NOW); // no key: not let in
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
  });

  it("a pin notice or a forward isn't someone writing (review)", async () => {
    world();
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

describe('talking stays in its area (review, 2026-12-20)', () => {
  it("someone in a room isn't talked to from the place's channel, nor the reverse", async () => {
    world();
    addRoomKey(db, 'den', 'u1');
    enterRoomPresence(db, 'u2', 'den', NOW - 30_000); // Vael stepped into her room
    await handleCharacterPost(message('Anyone about?', 'dock'), NOW);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(0);
    // Marrow goes in, and Vael is there: it counts.
    await handleCharacterPost(message('Knock knock.', 'den', 'dock'), NOW + 1);
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(TALK_GAIN);
  });

  it('a failure noting where they are never stops the post being handled', async () => {
    world();
    db.exec('DROP TABLE room_presence');
    await expect(handleCharacterPost(message('Hello there.'), NOW)).resolves.toBe('left as typed');
  });
});
