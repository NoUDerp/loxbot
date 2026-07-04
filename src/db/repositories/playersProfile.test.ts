import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer, getPlayer } from './players.js';

describe('players profile columns', () => {
  it('defaults profile fields to null on a new player', () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    const p = getPlayer(db, 'u1') as Record<string, unknown>;
    expect(p.bio).toBeNull();
    expect(p.pronouns).toBeNull();
    expect(p.origin).toBeNull();
    expect(p.demeanor).toBeNull();
    expect(p.portrait_url).toBeNull();
  });
});
