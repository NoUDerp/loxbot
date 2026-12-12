import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setWorldAiName } from '../db/repositories/config.js';
import { signAsAI } from './aiIdentity.js';

describe('signAsAI', () => {
  it('prefixes the message with the world AI name', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(signAsAI(db, '*Vael arrives.*')).toBe('**The Curious** · *Vael arrives.*');
    setWorldAiName(db, 'Aletheia');
    expect(signAsAI(db, 'hello')).toBe('**Aletheia** · hello');
  });
});
