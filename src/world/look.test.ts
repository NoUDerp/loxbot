import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, retirePlayer, setBalance, setCharacterProfile, setPlayerLocation } from '../db/repositories/players.js';
import { upsertMood } from '../db/repositories/mood.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { addFamiliarity, getFamiliarity } from './familiarity.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import { charactersHere, findTarget, insightsAbout, lookAt, NO_ONE_HERE, noticeLine, shouldPostNotice, WITHHELD } from './look.js';

const NOW = Date.UTC(2026, 11, 17, 12);
/** How well `id` knows `other` (2026-12-17: per pair, no general Perception). */
const knows = (db: Database.Database, id: string, other: string, points: number) => addFamiliarity(db, id, other, points - getFamiliarity(db, id, other));

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'bar', planet: 'retaw', place: 'bar', name: 'Bar', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
  setCharacterProfile(db, 'u2', { pronouns: 'she/her', bio: 'A glossy black corvid.', origin: 'Station-born', demeanor: 'Curious' });
  return db;
}

describe('lookAt — who can be looked at', () => {
  it('only an active character in the same place, and never yourself', () => {
    const db = world();
    expect(lookAt(db, 'u1', 'u1', NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/\/character/) });
    expect(lookAt(db, 'u1', 'nobody', NOW)).toMatchObject({ ok: false });
    setPlayerLocation(db, 'u2', 'bar');
    // Someone elsewhere gets the same answer as no one: a look tells nothing about other places.
    expect(lookAt(db, 'u1', 'u2', NOW)).toEqual({ ok: false, message: NO_ONE_HERE });
    setPlayerLocation(db, 'u2', null); // travelling
    expect(lookAt(db, 'u1', 'u2', NOW)).toEqual({ ok: false, message: NO_ONE_HERE });
    setPlayerLocation(db, 'u1', null);
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/need a character/) });
    setPlayerLocation(db, 'u1', 'dock');
    setPlayerLocation(db, 'u2', 'dock');
    retirePlayer(db, 'u2');
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: false });
    expect(lookAt(db, 'nobody', 'u1', NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/character/) });
  });

  it('shows the whole profile to a stranger, and nothing more', () => {
    const db = world();
    const out = lookAt(db, 'u1', 'u2', NOW);
    expect(out).toMatchObject({
      ok: true,
      profile: { name: 'Vael', species: 'corvid', pronouns: 'she/her', origin: 'Station-born', demeanor: 'Curious', bio: 'A glossy black corvid.' },
      insights: [],
      locationId: 'dock',
    });
    // The look shows no private numbers.
    expect(JSON.stringify(out)).not.toMatch(/balance|happiness/);
  });

  it('the first look at someone today teaches the looker about them, not about anyone else', () => {
    const db = world();
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, gained: 4, familiarity: 4 });
    expect(lookAt(db, 'u1', 'u2', NOW + 1)).toMatchObject({ ok: true, gained: 0, familiarity: 4 });
    expect(getFamiliarity(db, 'u2', 'u1')).toBe(0);
  });

  it('tells what the looker knows of that person, after the gain: 11 becomes 15 and shows a condition', () => {
    const db = world();
    createPlayer(db, { userId: 'u3', characterName: 'Loxen', species: 'fox', locationId: 'dock', now: 0 });
    knows(db, 'u1', 'u2', 11);
    knows(db, 'u1', 'u3', 90); // knowing someone else well tells nothing about Vael
    upsertMood(db, 'u2', { happiness: 50, energy: 10, comfort: 50, sociability: 50 });
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, familiarity: 15, insights: ['Vael looks worn out.'] });
    knows(db, 'u3', 'u2', 0);
    expect(lookAt(db, 'u3', 'u2', NOW)).toMatchObject({ ok: true, familiarity: 4, insights: [] });
  });

  it('withholds a bio, or typed pronouns, that the safety check keeps from the narrator', () => {
    const db = world();
    addServerTerm(db, 'glossy');
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, profile: { bio: WITHHELD, pronouns: 'she/her' } });
    setCharacterProfile(db, 'u2', { bio: 'Quiet.', pronouns: 'xe/glossy' });
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, profile: { bio: 'Quiet.', pronouns: WITHHELD } });
  });
});

describe('insightsAbout — what knowing them adds', () => {
  function rich() {
    const db = world();
    upsertMood(db, 'u2', { happiness: 50, energy: 10, comfort: 85, sociability: 55 });
    setBalance(db, 'u2', 12_000);
    for (const [id, name, kind] of [['cutter', 'Plasma Cutter', 'gear'], ['knife', 'Hunting Knife', 'gear'], ['rope', 'Rope', 'gear'], ['lamp', 'Lamp', 'gear'], ['ore', 'Iron Ore', 'material']] as const) {
      defineItem(db, { id, name, description: '', rarity: 'common', value: 1, kind, is_unique: 0 });
    }
    setStackQuantity(db, 'player', 'u2', 'ore', 5);
    setStackQuantity(db, 'player', 'u2', 'rope', 1);
    createInstance(db, 'cutter', 'player', 'u2', '[]');
    createInstance(db, 'knife', 'player', 'u2', '[]');
    createInstance(db, 'lamp', 'player', 'u2', '[]');
    return db;
  }

  it('adds more at each tier, in names and never pronouns', () => {
    const db = rich();
    expect(insightsAbout(db, 'u2', 14)).toEqual([]);
    expect(insightsAbout(db, 'u2', 15)).toEqual(['Vael looks worn out.']);
    expect(insightsAbout(db, 'u2', 35)).toEqual(['Vael looks worn out.', "Vael's purse looks heavy."]);
    const sharp = insightsAbout(db, 'u2', 55);
    expect(sharp).toHaveLength(3);
    expect(sharp[2]).toMatch(/^Vael carries: .+\.$/);
    expect(sharp[2]!.split(', ')).toHaveLength(3); // at most three pieces
    expect(sharp[2]).not.toMatch(/Iron Ore/); // gear only
    expect(insightsAbout(db, 'u2', 75)[0]).toBe('Vael looks worn out and looks at ease.');
    for (const line of insightsAbout(db, 'u2', 100)) expect(line).not.toMatch(/\b(she|her|he|him|his|they|their)\b/i);
  });

  it('says a steady character is steady, a poor one has a light purse, and no gear when there is none', () => {
    const db = world();
    upsertMood(db, 'u2', { happiness: 55, energy: 45, comfort: 60, sociability: 50 });
    setBalance(db, 'u2', 40);
    expect(insightsAbout(db, 'u2', 60)).toEqual([
      'Vael seems steady enough.', "Vael's purse looks nearly empty.", 'Vael carries no gear you can see.',
    ]);
  });
});

describe('noticing', () => {
  it('the target notices when they know the looker better than the looker knows them (before the look gains)', () => {
    const db = world();
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, noticed: false }); // strangers
    knows(db, 'u1', 'u2', 30);
    knows(db, 'u2', 'u1', 30);
    expect(lookAt(db, 'u1', 'u2', NOW + 86_400_000)).toMatchObject({ ok: true, noticed: false, familiarity: 33 });
    knows(db, 'u2', 'u1', 34); // above the looker's 33; this look takes the looker to 36, but noticing uses 33
    expect(lookAt(db, 'u1', 'u2', NOW + 2 * 86_400_000)).toMatchObject({ ok: true, noticed: true, familiarity: 36 });
    expect(getFamiliarity(db, 'u1', 'u2')).toBe(36);
  });

  it('posts a notice for a pair at most once an hour, and for a looker at most once in 10 minutes', () => {
    const db = world();
    expect(shouldPostNotice(db, 'u1', 'u2', NOW)).toBe(true);
    expect(shouldPostNotice(db, 'u1', 'u2', NOW + 59 * 60_000)).toBe(false);
    expect(shouldPostNotice(db, 'u3', 'u2', NOW)).toBe(true);
    expect(shouldPostNotice(db, 'u1', 'u4', NOW + 9 * 60_000)).toBe(false); // same looker, someone else, too soon
    expect(shouldPostNotice(db, 'u1', 'u4', NOW + 10 * 60_000)).toBe(true);
    expect(shouldPostNotice(db, 'u1', 'u2', NOW + 61 * 60_000)).toBe(true);
  });

  it('words the notice without pronouns', () => {
    expect(noticeLine('Vael', 'Marrow')).toBe('👁️ Vael notices Marrow watching');
    expect(noticeLine('Va*el', 'Mar_row')).toBe('👁️ Va\\*el notices Mar\\_row watching'); // names escaped (2026-12-29)
  });
});


describe('choosing whom to look at', () => {
  it('offers the other active characters in your place, matching what you typed', () => {
    const db = world();
    createPlayer(db, { userId: 'u3', characterName: 'Mira Okonkwo', species: 'human', locationId: 'dock', now: 0 });
    createPlayer(db, { userId: 'u4', characterName: 'Kestrel-9', species: 'android', locationId: 'bar', now: 0 });
    expect(charactersHere(db, 'u1', '')).toEqual([{ name: 'Mira Okonkwo', value: 'u3' }, { name: 'Vael', value: 'u2' }]);
    expect(charactersHere(db, 'u1', 'mi')).toEqual([{ name: 'Mira Okonkwo', value: 'u3' }]);
    expect(charactersHere(db, 'nobody', '')).toEqual([]);
  });

  it('takes a chosen id, or a typed name of someone here (any case), or yourself', () => {
    const db = world();
    expect(findTarget(db, 'u1', 'u2')).toEqual({ id: 'u2' });
    expect(findTarget(db, 'u1', 'vael')).toEqual({ id: 'u2' });
    expect(findTarget(db, 'u1', '  VAEL ')).toEqual({ id: 'u2' });
    expect(findTarget(db, 'u1', 'derpy')).toEqual({ id: 'u1' }); // lookAt then points to /character
    expect(findTarget(db, 'u1', 'Nobody')).toEqual({ error: NO_ONE_HERE });
    expect(findTarget(db, 'nobody', 'u2')).toMatchObject({ error: expect.stringMatching(/need a character/) });
  });

  it('never finds someone elsewhere, even by their id', () => {
    const db = world();
    setPlayerLocation(db, 'u2', 'bar');
    expect(findTarget(db, 'u1', 'u2')).toEqual({ error: NO_ONE_HERE });
    expect(findTarget(db, 'u1', 'Vael')).toEqual({ error: NO_ONE_HERE });
  });

  it('tells two characters with the same name apart by species, and refuses the name typed alone', () => {
    const db = world();
    createPlayer(db, { userId: 'u5', characterName: 'vael', species: 'human', locationId: 'dock', now: 0 });
    expect(charactersHere(db, 'u1', 'va')).toEqual([{ name: 'Vael (corvid)', value: 'u2' }, { name: 'vael (human)', value: 'u5' }]);
    expect(findTarget(db, 'u1', 'Vael')).toEqual({ error: 'More than one character here goes by Vael: pick one from the list.' });
    expect(findTarget(db, 'u1', 'u5')).toEqual({ id: 'u5' });
  });
});
