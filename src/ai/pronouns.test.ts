import { describe, expect, it } from 'vitest';
import { setCharacterProfile } from '../db/repositories/players.js';
import { ACTOR, buildWorld } from './doEval/world.js';
import { givenPronouns } from './profile.js';
import { pronounFamilies, pronounNotGiven } from './pronouns.js';

describe('pronounFamilies', () => {
  it('reads she and he from what a player wrote, and nothing from other sets', () => {
    expect([...pronounFamilies('she/her')]).toEqual(['she']);
    expect([...pronounFamilies('He/Him')]).toEqual(['he']);
    expect([...pronounFamilies('she/they')]).toEqual(['she']);
    expect([...pronounFamilies('he, they')]).toEqual(['he']);
    expect([...pronounFamilies('any pronouns')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('they/them')]).toEqual([]);
    expect([...pronounFamilies('xe/xem')]).toEqual([]);
    expect([...pronounFamilies('it/its')]).toEqual([]);
    expect([...pronounFamilies(null)]).toEqual([]);
  });
});

describe('pronounNotGiven', () => {
  const none = new Set<'she' | 'he'>();
  it('finds a he/she word that no character in the event was given', () => {
    expect(pronounNotGiven('Kestrel lifts the lamp, turning it in her hands.', none, '')).toBe('her');
    expect(pronounNotGiven('He waves at Vael.', none, '')).toBe('he');
    expect(pronounNotGiven('Kestrel steadies himself.', none, '')).toBe('himself');
    expect(pronounNotGiven('Kestrel lifts the lamp, turning it in their hands.', none, '')).toBeNull();
  });

  it('allows a family a character in the event was given', () => {
    expect(pronounNotGiven('Vael arrives, her steps quiet.', new Set(['she']), '')).toBeNull();
    expect(pronounNotGiven('Vael arrives, his steps quiet.', new Set(['she']), '')).toBe('his');
  });

  it("allows the event's own words, and the player's (\"tell Doran his ship is junk\")", () => {
    expect(pronounNotGiven('Kestrel tells Doran that his ship is a flying junk heap.', none, 'Kestrel tells Doran his ship is a flying junk heap')).toBeNull();
  });

  it('matches whole words only', () => {
    expect(pronounNotGiven('The hero gathers herbs and a shell; there, the helmet shines.', none, '')).toBeNull();
  });
});

describe('givenPronouns', () => {
  it("collects the families of the characters whose profiles the narrator is given", () => {
    const db = buildWorld();
    expect([...givenPronouns(db, [ACTOR, 'vael'])]).toEqual([]);
    setCharacterProfile(db, 'vael', { pronouns: 'she/her' });
    setCharacterProfile(db, ACTOR, { pronouns: 'they/them' });
    expect([...givenPronouns(db, [ACTOR, 'vael'])]).toEqual(['she']);
    expect([...givenPronouns(db, [ACTOR])]).toEqual([]);
  });
});
