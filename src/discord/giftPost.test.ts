import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setConfig } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { enterRoomPresence, leaveRoomPresence } from '../world/roomPresence.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import { setNarrationEnabled, setSceneLineCount } from '../ai/narration.js';
import { newestSceneRows } from '../db/repositories/sceneLines.js';
import { signAsAI } from './aiIdentity.js';
import { creditGiftLine, itemGiftLine, postGift } from './giftPost.js';

// A gift others see (2026-12-21): narrated where the giver is, the recipient pinged, and only them.
// Both are in the Den, a room at the Dock, where the line posts.
function db(narration: boolean) {
  const d = new Database(':memory:');
  applySchema(d);
  if (!narration) setConfig(d, 'narration_enabled', '0');
  upsertLocation(d, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  for (const [id, name] of [['u1', 'Kestrel'], ['u2', 'Vael']]) createPlayer(d, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
  createRoom(d, { threadId: 't-den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
  addRoomKey(d, 't-den', 'u2');
  enterRoomPresence(d, 'u1', 't-den', 0);
  enterRoomPresence(d, 'u2', 't-den', 0);
  return d;
}
const gift = { channelId: 't-den', locationId: 'dock', giver: 'Kestrel', recipient: 'Vael', item: 'Ore', actorId: 'u1', recipientId: 'u2' };
function client(send = vi.fn(async (...args: unknown[]) => ({ args, id: 'm1', channelId: 't-den' }))) {
  return { send, c: { channels: { fetch: async (id: string) => (id === 't-den' ? { isSendable: () => true, send } : null) } } as never };
}

describe('gift lines', () => {
  it('words an item gift as /do does, and a credit gift with no amount', () => {
    expect(itemGiftLine('Kestrel', 'Ore', 'Vael')).toBe('Kestrel gives Ore to Vael.');
    expect(creditGiftLine('Kestrel', 'Vael')).toBe('Kestrel hands some credits to Vael.');
  });
});

describe('postGift', () => {
  it('narration off: what changed and the plain line as a card, pinging only the recipient', async () => {
    const { send, c } = client();
    const d = db(false);
    setSceneLineCount(d, 5);
    await postGift(c, d, gift);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ content: '<@u2>', embeds: [{ description: '**🎁 Kestrel → Vael · 1× Ore**\n*Kestrel gives Ore to Vael.*' }] });
    expect((send.mock.calls[0][0] as { allowedMentions: unknown }).allowedMentions).toEqual({ users: ['u2'] });
  });

  it('the recipient gone from the room, or from the place, by the time it posts: the line, with nobody pinged (review)', async () => {
    const { send, c } = client();
    const d = db(false);
    leaveRoomPresence(d, 'u2');
    await postGift(c, d, gift);
    expect(send.mock.calls[0][0]).toEqual({ embeds: [expect.objectContaining({ description: '**🎁 Kestrel → Vael · 1× Ore**\n*Kestrel gives Ore to Vael.*' })], allowedMentions: { parse: [] } });
    setPlayerLocation(d, 'u2', null);
    await postGift(c, d, { ...gift, channelId: 't-den' });
    expect((send.mock.calls[1][0] as { content?: string }).content).toBeUndefined();
  });

  it("narration on: the narrator is asked about the place, not the room's thread, and its line is posted with the ping", async () => {
    const { send, c } = client();
    const resolve = vi.fn(async () => '*Kestrel presses the ore into Vael\'s palm.*');
    const d = db(true);
    await postGift(c, d, gift, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '*Kestrel gives Ore to Vael.*', { kind: 'gift', keep: ['Kestrel', 'Ore', 'Vael'], actorId: 'u1', with: ['u2'], sceneChannel: 't-den' });
    expect(send.mock.calls[0][0]).toMatchObject({ content: '<@u2>', embeds: [{ description: "**🎁 Kestrel → Vael · 1× Ore**\n*Kestrel presses the ore into Vael's palm.*" }], allowedMentions: { users: ['u2'] } });
  });

  it("escapes the names inside the narrator's line, as the plain line does (review, 2026-12-30)", async () => {
    const { send, c } = client();
    const resolve = vi.fn(async () => '*Kestrel hands Vael the Ferro_Ore.*');
    await postGift(c, db(true), { ...gift, item: 'Ferro_Ore' }, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '**🎁 Kestrel → Vael · 1× Ferro\\_Ore**\n*Kestrel hands Vael the Ferro\\_Ore.*' }] });
  });

  it("escapes another character's name the narrator brought in from story memory (review, 2026-12-30)", async () => {
    const { send, c } = client();
    const d = db(true);
    createPlayer(d, { userId: 'u3', characterName: 'Ma_rrow', species: 's', locationId: 'dock', now: 0 });
    await postGift(c, d, gift, vi.fn(async () => '*Kestrel hands Vael the ore as Ma_rrow watches.*'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '**🎁 Kestrel → Vael · 1× Ore**\n*Kestrel hands Vael the ore as Ma\\_rrow watches.*' }] });
  });

  it('story memory keeps the names as typed, so the narrator never copies the escapes (review, 2026-12-30)', async () => {
    const { send, c } = client();
    const d = db(true);
    await postGift(c, d, { ...gift, item: 'Ferro_Ore' }, vi.fn(async () => '*Kestrel hands Vael the Ferro_Ore.*'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(newestSceneRows(d, 't-den', 8).map((r) => r.text)).toEqual(['Kestrel hands Vael the Ferro_Ore.']);
  });

  it('a card refused: the signed line, still pinging only the recipient', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = db(false);
    const send = vi.fn(async (o: { embeds?: unknown }) => { if (o.embeds) throw new Error('Invalid Form Body'); return { id: 'm2', channelId: 't-den' }; });
    await postGift(client(send as never).c, d, gift);
    expect(send).toHaveBeenLastCalledWith({ content: `<@u2> ${signAsAI(d, '**🎁 Kestrel → Vael · 1× Ore**\n*Kestrel gives Ore to Vael.*')}`, allowedMentions: { users: ['u2'] } });
  });

  it('a credit gift: no amount, and the names it keeps are the two characters', async () => {
    const { send, c } = client();
    const resolve = vi.fn(async (_d: unknown, _l: string, canonical: string) => canonical);
    const d = db(true);
    await postGift(c, d, { ...gift, item: undefined }, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '*Kestrel hands some credits to Vael.*', expect.objectContaining({ keep: ['Kestrel', 'Vael'] }));
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '**💳 Kestrel → Vael · some credits**\n*Kestrel hands some credits to Vael.*' }] });
  });

  it('a name with markdown: the narrator reads it as it is; the summary and the plain line, when posted, escape it', async () => {
    const { send, c } = client();
    const resolve = vi.fn(async (_d: unknown, _l: string, canonical: string) => canonical);
    const d = db(true);
    await postGift(c, d, { ...gift, giver: '*Bold* [x](y)' }, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '**Bold* [x](y) gives Ore to Vael.*', expect.anything());
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '**🎁 \\*Bold\\* \\[x](y) → Vael · 1× Ore**\n*\\*Bold\\* \\[x](y) gives Ore to Vael.*' }] });
  });

  it('a name on the blocklist, the giver, the recipient or the item: nothing is posted, as with /do', async () => {
    const { send, c } = client();
    const d = db(false);
    addServerTerm(d, 'Kestrel');
    await postGift(c, d, gift);
    await postGift(c, d, { ...gift, item: undefined });
    addServerTerm(d, 'Vael');
    await postGift(c, d, { ...gift, giver: 'Mara' });
    addServerTerm(d, 'Ore');
    await postGift(c, d, { ...gift, giver: 'Mara', recipient: 'Doran' });
    expect(send).not.toHaveBeenCalled();
  });

  it('escapes every name: the giver, the item and the recipient; the scene keeps them as typed (review, 2026-12-30)', async () => {
    const { send, c } = client();
    const d = db(false);
    setNarrationEnabled(d, true);
    await postGift(c, d, { ...gift, giver: '_K_', item: '**Ore**', recipient: '[V](x)' }, async (_d, _l, canonical) => canonical);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '**🎁 \\_K\\_ → \\[V](x) · 1× \\*\\*Ore\\*\\***\n*\\_K\\_ gives \\*\\*Ore\\*\\* to \\[V](x).*' }] });
    expect(newestSceneRows(d, 't-den', 8).map((r) => r.text)).toEqual(['_K_ gives **Ore** to [V](x).']);
  });

  it("can't send, or no client channels: nothing, never a throw", async () => {
    const send = vi.fn();
    const closed = { channels: { fetch: async () => ({ isSendable: () => false, send }) } } as never;
    await postGift(closed, db(false), gift);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(postGift({} as never, db(false), gift)).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});
