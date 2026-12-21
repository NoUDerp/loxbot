import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setConfig } from '../db/repositories/config.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import { signAsAI } from './aiIdentity.js';
import { creditGiftLine, itemGiftLine, postGift } from './giftPost.js';

// A gift others see (2026-12-21): narrated where the giver is, the recipient pinged, and only them.
function db(narration: boolean) {
  const d = new Database(':memory:');
  applySchema(d);
  if (!narration) setConfig(d, 'narration_enabled', '0');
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
  it('narration off: the plain line as a card, pinging only the recipient', async () => {
    const { send, c } = client();
    await postGift(c, db(false), gift);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ content: '<@u2>', embeds: [{ description: '*Kestrel gives Ore to Vael.*' }], allowedMentions: { users: ['u2'] } });
  });

  it("narration on: the narrator is asked about the place, not the room's thread, and its line is posted with the ping", async () => {
    const { send, c } = client();
    const resolve = vi.fn(async () => '*Kestrel presses the ore into Vael\'s palm.*');
    const d = db(true);
    await postGift(c, d, gift, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '*Kestrel gives Ore to Vael.*', { kind: 'gift', keep: ['Kestrel', 'Ore', 'Vael'], actorId: 'u1', with: ['u2'], sceneChannel: 't-den' });
    expect(send.mock.calls[0][0]).toMatchObject({ content: '<@u2>', embeds: [{ description: "*Kestrel presses the ore into Vael's palm.*" }], allowedMentions: { users: ['u2'] } });
  });

  it('a card refused: the signed line, still pinging only the recipient', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = db(false);
    const send = vi.fn(async (o: { embeds?: unknown }) => { if (o.embeds) throw new Error('Invalid Form Body'); return { id: 'm2', channelId: 't-den' }; });
    await postGift(client(send as never).c, d, gift);
    expect(send).toHaveBeenLastCalledWith({ content: `<@u2> ${signAsAI(d, '*Kestrel gives Ore to Vael.*')}`, allowedMentions: { users: ['u2'] } });
  });

  it('a credit gift: no amount, and the names it keeps are the two characters', async () => {
    const { send, c } = client();
    const resolve = vi.fn(async (_d: unknown, _l: string, canonical: string) => canonical);
    const d = db(true);
    await postGift(c, d, { ...gift, item: undefined }, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '*Kestrel hands some credits to Vael.*', expect.objectContaining({ keep: ['Kestrel', 'Vael'] }));
  });

  it('a name with markdown: the narrator reads it as it is; the plain line, when posted, escapes it', async () => {
    const { send, c } = client();
    const resolve = vi.fn(async (_d: unknown, _l: string, canonical: string) => canonical);
    const d = db(true);
    await postGift(c, d, { ...gift, giver: '*Bold* [x](y)' }, resolve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledWith(d, 'dock', '**Bold* [x](y) gives Ore to Vael.*', expect.anything());
    expect(send.mock.calls[0][0]).toMatchObject({ embeds: [{ description: '*\\*Bold\\* \\[x](y) gives Ore to Vael.*' }] });
  });

  it('a name on the blocklist: nothing is posted, as with /do', async () => {
    const { send, c } = client();
    const d = db(false);
    addServerTerm(d, 'Vael');
    await postGift(c, d, gift);
    addServerTerm(d, 'Ore');
    await postGift(c, d, { ...gift, recipient: 'Mara' });
    expect(send).not.toHaveBeenCalled();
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
