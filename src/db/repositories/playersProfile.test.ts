import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer, getPlayer, getCharacterProfile, setCharacterProfile } from './players.js';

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

describe('character profile accessors', () => {
  it('updates only provided fields and never touches species', () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    setCharacterProfile(db, 'u1', { name: 'Vael Corr', bio: 'Talks to ships.', pronouns: 'they/them' });
    const p = getPlayer(db, 'u1')!;
    expect(p.character_name).toBe('Vael Corr');
    expect(p.species).toBe('thren');
    const prof = getCharacterProfile(db, 'u1')!;
    expect(prof.bio).toBe('Talks to ships.');
    expect(prof.pronouns).toBe('they/them');
    expect(prof.origin).toBeNull();
    // A second partial update leaves earlier fields intact.
    setCharacterProfile(db, 'u1', { demeanor: 'Guarded' });
    expect(getCharacterProfile(db, 'u1')!.bio).toBe('Talks to ships.');
    expect(getCharacterProfile(db, 'u1')!.demeanor).toBe('Guarded');
  });
});
