import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer, getBalance, setPlayerLocation } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { enterRoomPresence } from '../world/roomPresence.js';

// /give credits:<n> (2026-12-20): asked 👍 privately with the exact amount, then the shared rule, then the
// recipient pinged where it happened, without the amount.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const prompt = vi.hoisted(() => ({ askChoice: vi.fn(), askYesNo: vi.fn() }));
vi.mock('../discord/reactionPrompt.js', () => prompt);
const gift = vi.hoisted(() => ({ postCreditGift: vi.fn(async () => true) }));
vi.mock('../discord/creditGift.js', () => gift);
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
  gift.postCreditGift.mockClear();
});

function run(credits: number | null, channelId = 'dock', to = 'u2') {
  const user = (id: string) => ({ id, username: id, toString: () => `<@${id}>` });
  const interaction = {
    guildId: 'g1', channelId, user: user('u1'), client: { fake: true }, guild: null,
    options: { getUser: () => user(to), getInteger: (k: string) => (k === 'credits' ? credits : null) },
    editReply: vi.fn(async () => {}),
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

  it('asks privately with the exact amount, gives, and pings the recipient where they both are, not where it was typed', async () => {
    const { go, last } = run(30, 'off-topic');
    await go();
    expect(prompt.askYesNo).toHaveBeenCalledWith(expect.anything(), 'Give 30 credits to Vael (<@u2>)? You have 100. They are theirs to keep.', { private: true });
    expect(prompt.askChoice).not.toHaveBeenCalled();
    expect(both()).toEqual([70, 30]);
    expect(last()).toBe('You give 30 credits to <@u2>.');
    expect(gift.postCreditGift).toHaveBeenCalledWith({ fake: true }, db, 'dock', 'u1', 'u2');
  });

  it("in a room, the ping goes to the room's thread", async () => {
    enterRoomPresence(db, 'u1', 'den', 0);
    enterRoomPresence(db, 'u2', 'den', 0);
    await run(5, 'off-topic').go();
    expect(both()).toEqual([95, 5]);
    expect(gift.postCreditGift).toHaveBeenCalledWith({ fake: true }, db, 'den', 'u1', 'u2');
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
    expect(gift.postCreditGift).not.toHaveBeenCalled();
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
    expect(gift.postCreditGift).not.toHaveBeenCalled();
  });

  it('without credits, it gives an item as before', async () => {
    const { go, last } = run(null);
    await go();
    expect(prompt.askYesNo).not.toHaveBeenCalled();
    expect(last()).toBe('You have nothing to give.');
  });
});
