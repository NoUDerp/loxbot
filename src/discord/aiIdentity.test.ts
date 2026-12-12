import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setSafetyAiName, setWorldAiName } from '../db/repositories/config.js';
import { createPlayer } from '../db/repositories/players.js';
import { feedWhere, feedWho, formatModFeed, signAsAI } from './aiIdentity.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('signAsAI', () => {
  it('prefixes the message with the world AI name', () => {
    const db = freshDb();
    expect(signAsAI(db, '*Vael arrives.*')).toBe('**The Curious** · *Vael arrives.*');
    setWorldAiName(db, 'Aletheia');
    expect(signAsAI(db, 'hello')).toBe('**Aletheia** · hello');
  });
});

describe('mod-feed formatting', () => {
  it('signs feed lines as The Safety, independent of the world voice', () => {
    const db = freshDb();
    setWorldAiName(db, 'Aletheia');
    expect(formatModFeed(db, 'Theft')).toBe('**The Safety** · Theft');
    setSafetyAiName(db, 'Warden');
    expect(formatModFeed(db, 'Theft')).toBe('**Warden** · Theft');
  });

  it('names a registered character with a mention, and falls back to the bare mention', () => {
    const db = freshDb();
    createPlayer(db, { userId: '42', characterName: 'Vael', species: 's', locationId: 'L1', now: 1 });
    expect(feedWho(db, '42')).toBe('Vael (<@42>)');
    expect(feedWho(db, '99')).toBe('<@99>');
  });

  it('links a location channel, or adds nothing without one', () => {
    expect(feedWhere('123')).toBe(' at <#123>');
    expect(feedWhere(null)).toBe('');
    expect(feedWhere(undefined)).toBe('');
  });
});
