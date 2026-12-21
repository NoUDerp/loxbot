import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer, getBalance, setPlayerLocation } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from '../world/inventory.js';
import { enterRoomPresence } from '../world/roomPresence.js';

// /give credits:<n> (2026-12-20): asked 👍 privately with the exact amount, then the shared rule. Since
// 2026-12-21 a gift, of credits or an item, is narrated where it happened, pinging the recipient; a credit
// gift's line never has the amount.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const prompt = vi.hoisted(() => ({ askChoice: vi.fn(), askYesNo: vi.fn() }));
vi.mock('../discord/reactionPrompt.js', () => prompt);
const gift = vi.hoisted(() => ({ postGift: vi.fn(async () => {}) }));
vi.mock('../discord/giftPost.js', async (real) => ({ ...(await real<typeof import('../discord/giftPost.js')>()), postGift: gift.postGift }));
const { default: give } = await import('./give.js');

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  for (const [id, name] of [['u1', 'Kestrel'], ['u2', 'Vael']]) createPlayer(db, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
  addBalance(db, 'u1', 100);
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
  addRoomKey(db, 'den', 'u2');
  prompt.askChoice.mockReset();
  prompt.askYesNo.mockReset().mockResolvedValue(true);
  gift.postGift.mockClear();
});

function run(credits: number | null, channelId = 'dock', to = 'u2', onReply?: (content: string) => void) {
  const user = (id: string) => ({ id, username: id, toString: () => `<@${id}>` });
  const interaction = {
    guildId: 'g1', channelId, user: user('u1'), client: { fake: true }, guild: null,
    options: { getUser: () => user(to), getInteger: (k: string) => (k === 'credits' ? credits : null) },
    editReply: vi.fn(async (o: { content: string }) => { onReply?.(o.content); }),
  };
  const last = () => (interaction.editReply.mock.calls.at(-1) as unknown as [{ content: string }])[0].content;
  return { go: () => give.execute(interaction as never), last };
}
const both = () => [getBalance(db, 'u1'), getBalance(db, 'u2')];

describe('/give credits', () => {
  it('has an optional credits option of at least 1', () => {
    const opt = (give.data.toJSON().options ?? []).find((o) => o.name === 'credits') as { required?: boolean; min_value?: number } | undefined;
    expect(opt).toMatchObject({ min_value: 1 });
    expect(opt?.required ?? false).toBe(false);
  });

  it('asks privately with the exact amount, gives, and is seen where they both are, not where it was typed, with no amount', async () => {
    const { go, last } = run(30, 'off-topic');
    await go();
    expect(prompt.askYesNo).toHaveBeenCalledWith(expect.anything(), 'Give 30 credits to Vael (<@u2>)? You have 100. They are theirs to keep.', { private: true });
    expect(prompt.askChoice).not.toHaveBeenCalled();
    expect(both()).toEqual([70, 30]);
    expect(last()).toBe('You give 30 credits to <@u2>.');
    expect(gift.postGift).toHaveBeenCalledWith({ fake: true }, db, {
      channelId: 'dock', locationId: 'dock', giver: 'Kestrel', recipient: 'Vael', actorId: 'u1', recipientId: 'u2',
    });
  });

  it("in a room, the line goes to the room's thread; the narrator is told the place", async () => {
    enterRoomPresence(db, 'u1', 'den', 0);
    enterRoomPresence(db, 'u2', 'den', 0);
    await run(5, 'off-topic').go();
    expect(both()).toEqual([95, 5]);
    expect(gift.postGift).toHaveBeenCalledWith({ fake: true }, db, expect.objectContaining({ channelId: 'den', locationId: 'dock' }));
  });

  it('declined or unanswered: nothing moves, nobody pinged', async () => {
    prompt.askYesNo.mockResolvedValueOnce(false);
    const a = run(30);
    await a.go();
    expect(a.last()).toBe('Give cancelled.');
    prompt.askYesNo.mockResolvedValueOnce(null);
    const b = run(30);
    await b.go();
    expect(b.last()).toBe('Give cancelled (timed out).');
    expect(both()).toEqual([100, 0]);
    expect(gift.postGift).not.toHaveBeenCalled();
  });

  it('more than they have, or someone not here: told before any question', async () => {
    const a = run(101);
    await a.go();
    expect(a.last()).toBe('You only have 100 credits.');
    setPlayerLocation(db, 'u2', 'pier');
    const b = run(5);
    await b.go();
    expect(b.last()).toBe("They aren't here with you.");
    expect(prompt.askYesNo).not.toHaveBeenCalled();
    expect(both()).toEqual([100, 0]);
  });

  it('they left while the question waited: nothing moves, nobody pinged', async () => {
    prompt.askYesNo.mockImplementationOnce(async () => { setPlayerLocation(db, 'u2', 'pier'); return true; });
    const { go, last } = run(30);
    await go();
    expect(last()).toBe("Cannot give: They aren't here with you.");
    expect(both()).toEqual([100, 0]);
    expect(gift.postGift).not.toHaveBeenCalled();
  });

  it('without credits, it gives an item as before', async () => {
    const { go, last } = run(null);
    await go();
    expect(prompt.askYesNo).not.toHaveBeenCalled();
    expect(last()).toBe('You have nothing to give.');
    expect(gift.postGift).not.toHaveBeenCalled();
  });

  it('an item gift is seen too (2026-12-21): by its name, where they are, pinging the recipient', async () => {
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 2, 0);
    prompt.askChoice.mockResolvedValueOnce('stack:ore');
    const { go, last } = run(null, 'off-topic');
    await go();
    expect(last()).toBe('You give Ore to <@u2>.');
    expect(gift.postGift).toHaveBeenCalledWith({ fake: true }, db, {
      channelId: 'dock', locationId: 'dock', giver: 'Kestrel', recipient: 'Vael', item: 'Ore', actorId: 'u1', recipientId: 'u2',
    });
  });

  it("an item gift in a room is seen in the room's thread", async () => {
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 2, 0);
    enterRoomPresence(db, 'u1', 'den', 0);
    enterRoomPresence(db, 'u2', 'den', 0);
    prompt.askChoice.mockResolvedValueOnce('stack:ore');
    await run(null, 'den').go();
    expect(gift.postGift).toHaveBeenCalledWith({ fake: true }, db, expect.objectContaining({ channelId: 'den', locationId: 'dock', item: 'Ore' }));
  });

  it('where the giver is, read as it is given: moving during the reply changes nothing (review)', async () => {
    const { go } = run(30, 'dock', 'u2', (content) => { if (content.startsWith('You give')) setPlayerLocation(db, 'u1', 'pier'); });
    await go();
    expect(gift.postGift).toHaveBeenCalledWith({ fake: true }, db, expect.objectContaining({ channelId: 'dock', locationId: 'dock' }));
  });

  it('an item gift that failed is not seen', async () => {
    defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 2, 0);
    prompt.askChoice.mockImplementationOnce(async () => { setPlayerLocation(db, 'u2', 'pier'); return 'stack:ore'; });
    const { go, last } = run(null);
    await go();
    expect(last()).toBe("Cannot give: They aren't here with you.");
    expect(gift.postGift).not.toHaveBeenCalled();
  });
});
