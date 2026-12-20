import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import { creditGiftLine, postCreditGift } from './creditGift.js';

function world(name: string) {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: name, species: 's', locationId: 'dock', now: 0 });
  return db;
}

describe('the credit gift line (2026-12-20)', () => {
  it('pings the recipient, names the giver, and never says the amount', () => {
    expect(creditGiftLine(world('Kestrel'), 'u1', 'u2')).toBe('<@u2>, Kestrel hands you some credits.');
  });

  it('a name as written, never as formatting or a link', () => {
    expect(creditGiftLine(world('*Bold* [x](y)'), 'u1', 'u2')).toBe('<@u2>, \\*Bold\\* \\[x](y) hands you some credits.');
  });

  it('a name now on the blocklist is not shown', () => {
    const db = world('Grimjaw');
    addServerTerm(db, 'grimjaw');
    expect(creditGiftLine(db, 'u1', 'u2')).toBe('<@u2>, someone hands you some credits.');
  });

  it('sends with only the recipient allowed to be pinged; false when it cannot send', async () => {
    const db = world('Kestrel');
    const send = vi.fn(async () => ({}));
    const client = { channels: { fetch: async () => ({ isSendable: () => true, send }) } };
    expect(await postCreditGift(client as never, db, 'dock', 'u1', 'u2')).toBe(true);
    expect(send).toHaveBeenCalledWith({ content: '<@u2>, Kestrel hands you some credits.', allowedMentions: { users: ['u2'] } });
    const closed = { channels: { fetch: async () => ({ isSendable: () => false, send }) } };
    expect(await postCreditGift(closed as never, db, 'dock', 'u1', 'u2')).toBe(false);
    const gone = { channels: { fetch: async () => { throw new Error('gone'); } } };
    expect(await postCreditGift(gone as never, db, 'dock', 'u1', 'u2')).toBe(false);
  });
});
