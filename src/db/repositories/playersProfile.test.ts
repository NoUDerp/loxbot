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

describe('profile screen record', () => {
  it('starts empty, round-trips, and survives an older database without the column', async () => {
    const { getProfileScreen, setProfileScreen } = await import('./players.js');
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    expect(getProfileScreen(db, 'u1')).toBeNull();
    setProfileScreen(db, 'u1', '{"hash":"h","ok":true}');
    expect(getProfileScreen(db, 'u1')).toBe('{"hash":"h","ok":true}');

    const old = new Database(':memory:');
    old.exec('CREATE TABLE players (user_id TEXT PRIMARY KEY, character_name TEXT NOT NULL, species TEXT NOT NULL, current_location_id TEXT, state TEXT NOT NULL DEFAULT \'active\', created_at INTEGER NOT NULL)');
    applySchema(old);
    const cols = (old.prepare('PRAGMA table_info(players)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('profile_screen');
  });
});
