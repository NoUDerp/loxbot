import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addSpecies } from '../db/repositories/species.js';
import { setSpawnLocationId, setPrisonPlanet, addPrisonCell, setTraitOptions } from '../db/repositories/config.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { getPlayer, getBalance, getCharacterProfile, retirePlayer, addBalance } from '../db/repositories/players.js';
import { getLastPlayAt } from '../db/repositories/mood.js';
import { adjustMood, getMood, playAction } from '../world/mood.js';
import { registerCharacter, whereToStart } from './register.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  addSpecies(db, 'vulpine');
  upsertLocation(db, { id: 'spawn', planet: 'abrogate', place: 'cell', name: 'abrogate-cell', now: 1 });
  setSpawnLocationId(db, 'spawn');
  return db;
}

describe('registerCharacter', () => {
  it('refuses a name or bio with a blocked word, creating nothing', () => {
    const db = world();
    expect(registerCharacter(db, { userId: 'u1', name: 'Heil Hitler', species: 'vulpine', now: 1 }, () => 0)).toMatchObject({ ok: false });
    expect(registerCharacter(db, { userId: 'u1', name: 'Adolf Hitler', species: 'vulpine', now: 1 }, () => 0)).toMatchObject({ ok: false });
    expect(registerCharacter(db, { userId: 'u1', name: 'K'.repeat(33), species: 'vulpine', now: 1 }, () => 0))
      .toMatchObject({ ok: false, message: 'That name is longer than 32 characters. Please choose another.' });
    expect(registerCharacter(db, { userId: 'u1', name: '[Kes](https://x.io)', species: 'vulpine', now: 1 }, () => 0))
      .toMatchObject({ ok: false, message: 'That name looks like a link or a mention. Please choose another.' });
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1, profile: { bio: 'k1ll y0urself' } }, () => 0);
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/bio/) });
    expect(getPlayer(db, 'u1')).toBeUndefined();
  });

  it('creates a player at spawn', () => {
    const db = world();
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    expect(res).toMatchObject({ ok: true, spawnId: 'spawn' });
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('spawn');
  });

  it('rejects an unknown species', () => {
    const db = world();
    const res = registerCharacter(db, { userId: 'u1', name: 'X', species: 'martian', now: 1 }, () => 0);
    expect(res.ok).toBe(false);
    expect(getPlayer(db, 'u1')).toBeUndefined();
  });

  it('rejects when already registered', () => {
    const db = world();
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen2', species: 'vulpine', now: 2 }, () => 0);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/already/i);
  });

  it('rejects when spawn is not configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    addSpecies(db, 'vulpine');
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/configured/i);
  });

  it('rejects when the spawn location is retired', () => {
    const db = world();
    retireLocation(db, 'spawn');
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/configured/i);
    expect(getPlayer(db, 'u1')).toBeUndefined();
  });

  it('spawns a new character imprisoned at a prison cell', () => {
    const db = new Database(':memory:');
    applySchema(db);
    addSpecies(db, 'vulpine');
    upsertLocation(db, { id: 'cell', planet: 'penal', place: 'cell', name: 'penal-cell', now: 1 });
    setPrisonPlanet(db, 'penal');
    addPrisonCell(db, 'cell');
    const res = registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1 }, () => 0);
    expect(res).toMatchObject({ ok: true, spawnId: 'cell', imprisoned: true });
    expect(getPlayer(db, 'u1')).toMatchObject({ current_location_id: 'cell', imprisoned: 1 });
  });
});

describe('registerCharacter — pronouns typed in orientation (2026-12-16)', () => {
  const reg = (db: ReturnType<typeof world>, pronouns: string | null) =>
    registerCharacter(db, { userId: 'u1', name: 'Vael', species: 'vulpine', now: 1, profile: { pronouns } }, () => 0);

  it('takes any pronouns typed, trimmed, and none for a blank box', () => {
    const db = world();
    expect(reg(db, '  xe/xem ').ok).toBe(true);
    expect(getCharacterProfile(db, 'u1')!.pronouns).toBe('xe/xem');
    const blank = world();
    expect(reg(blank, '   ').ok).toBe(true);
    expect(getCharacterProfile(blank, 'u1')!.pronouns).toBeNull();
  });

  it('refuses typed pronouns that break the rules, creating nothing — but never a GM-listed option', () => {
    const db = world();
    const r = reg(db, 'see discord.gg/abc');
    expect(r).toMatchObject({ ok: false, message: 'Your pronouns may not contain a link. Please change them.' });
    expect(getPlayer(db, 'u1')).toBeUndefined();
    setTraitOptions(db, 'pronouns', ['she/her (fem)']);
    expect(reg(db, 'she/her (fem)').ok).toBe(true);
  });
});

describe('registerCharacter profile + starter', () => {
  it('grants the starter balance and stores profile fields', () => {
    const db = world();
    const res = registerCharacter(
      db,
      { userId: 'u1', name: 'Vael', species: 'vulpine', now: 1, profile: { bio: 'Hi', pronouns: 'they/them' } },
      () => 0,
    );
    expect(res.ok).toBe(true);
    expect(getBalance(db, 'u1')).toBe(1000);
    expect(getCharacterProfile(db, 'u1')!.bio).toBe('Hi');
    expect(getCharacterProfile(db, 'u1')!.pronouns).toBe('they/them');
  });

  it('resets balance to exactly the starter on re-registration after retirement (no accumulation)', () => {
    const db = world();
    registerCharacter(db, { userId: 'u1', name: 'Vael', species: 'vulpine', now: 1 }, () => 0);
    expect(getBalance(db, 'u1')).toBe(1000);

    // Simulate earnings while active.
    addBalance(db, 'u1', 5000);
    expect(getBalance(db, 'u1')).toBe(6000);

    // Player leaves the guild -> retired, balance untouched.
    retirePlayer(db, 'u1');

    // Re-register (same species) after retirement.
    const res = registerCharacter(db, { userId: 'u1', name: 'Vael', species: 'vulpine', now: 2 }, () => 0);
    expect(res.ok).toBe(true);
    expect(getBalance(db, 'u1')).toBe(1000);
  });

  it('resets mood and play-cooldown to defaults on re-registration after retirement', () => {
    const db = world();
    registerCharacter(db, { userId: 'u1', name: 'Vael', species: 'vulpine', now: 1 }, () => 0);

    // Simulate mood changes and a play action while active.
    adjustMood(db, 'u1', { happiness: 40, energy: 40 });
    expect(getMood(db, 'u1')).toMatchObject({ happiness: 90, energy: 90 });
    playAction(db, 'u1', 'game', 1000);
    expect(getLastPlayAt(db, 'u1')).not.toBe(0);

    // Player leaves the guild -> retired.
    retirePlayer(db, 'u1');

    // Re-register (same species) after retirement.
    const res = registerCharacter(db, { userId: 'u1', name: 'Vael', species: 'vulpine', now: 2 }, () => 0);
    expect(res.ok).toBe(true);
    expect(getMood(db, 'u1')).toEqual({ happiness: 50, energy: 50, comfort: 50, sociability: 50 });
    expect(getLastPlayAt(db, 'u1')).toBe(0);
  });
});

describe('whereToStart — what a new character is told after the welcome', () => {
  it('links the channel they start in, and says what to do there', () => {
    expect(whereToStart('123', false)).toBe(
      "You're in <#123>: go there to begin. Its pinned roster shows who's here; "
      + "`/move` takes you onward, `/map` shows the places you've found, and `/character` shows your sheet.",
    );
    expect(whereToStart('9', true)).toBe(
      "Your cell is <#9>: go there to begin. Until you're released, `/move` reaches only the prison's places; `/character` shows your sheet.",
    );
  });

  it('says their messages are reposted as their character, and how not to, while that is so', () => {
    const line = '\n\nYour messages in game channels are reposted as your character, and the narrator remembers them as part of the scene. Start one with `\\` to speak as yourself, or turn it off on `/character`.';
    expect(whereToStart('123', false, true)).toBe(whereToStart('123', false) + line);
    expect(whereToStart('9', true, true)).toBe(whereToStart('9', true) + line);
  });
});
