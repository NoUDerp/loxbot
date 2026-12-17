import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, retirePlayer, setBalance, setCharacterProfile, setPlayerLocation } from '../db/repositories/players.js';
import { upsertMood } from '../db/repositories/mood.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { addSkill, getSkill } from './skills.js';
import { charactersHere, findTarget, insightsAbout, lookAt, noticeLine, shouldPostNotice } from './look.js';

const NOW = Date.UTC(2026, 11, 17, 12);
const set = (db: Database.Database, id: string, points: number) =>
  db.prepare("INSERT INTO player_skills (user_id, skill, points) VALUES (?, 'perception', ?) ON CONFLICT(user_id, skill) DO UPDATE SET points = excluded.points").run(id, points);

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
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/isn't here/) });
    setPlayerLocation(db, 'u2', 'dock');
    retirePlayer(db, 'u2');
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: false });
    expect(lookAt(db, 'nobody', 'u1', NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/character/) });
  });

  it('shows the whole profile, whatever the Perception', () => {
    const db = world();
    set(db, 'u1', 0);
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

  it('raises Perception for the first look at someone today', () => {
    const db = world();
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, gained: 4, perception: 14 });
    expect(lookAt(db, 'u1', 'u2', NOW + 1)).toMatchObject({ ok: true, gained: 0, perception: 14 });
  });
});

describe('insightsAbout — what Perception adds', () => {
  function rich() {
    const db = world();
    upsertMood(db, 'u2', { happiness: 50, energy: 10, comfort: 85, sociability: 55 });
    setBalance(db, 'u2', 12_000);
    for (const [id, name, kind] of [['cutter', 'Plasma Cutter', 'gear'], ['knife', 'Hunting Knife', 'gear'], ['rope', 'Rope', 'gear'], ['lamp', 'Lamp', 'gear'], ['ore', 'Iron Ore', 'material']] as const) {
      defineItem(db, { id, name, description: '', rarity: 'common', value: 1, kind, is_unique: 0, max_stack: 0 });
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
  it('the target notices only with more Perception than the looker (before the look gains)', () => {
    const db = world();
    set(db, 'u1', 30);
    set(db, 'u2', 30);
    expect(lookAt(db, 'u1', 'u2', NOW)).toMatchObject({ ok: true, noticed: false, perception: 33 });
    set(db, 'u2', 34); // above the looker's 33; this look then takes the looker to 36, but noticing uses 33
    expect(lookAt(db, 'u1', 'u2', NOW + 86_400_000)).toMatchObject({ ok: true, noticed: true, perception: 36 });
    expect(getSkill(db, 'u1', 'perception')).toBe(36);
  });

  it('posts a notice for a pair at most once an hour', () => {
    const db = world();
    expect(shouldPostNotice(db, 'u1', 'u2', NOW)).toBe(true);
    expect(shouldPostNotice(db, 'u1', 'u2', NOW + 59 * 60_000)).toBe(false);
    expect(shouldPostNotice(db, 'u3', 'u2', NOW)).toBe(true);
    expect(shouldPostNotice(db, 'u1', 'u2', NOW + 61 * 60_000)).toBe(true);
  });

  it('words the notice without pronouns', () => {
    expect(noticeLine('Vael', 'Derpy')).toBe('*Vael notices Derpy watching.*');
  });
});

describe('addSkill is used for Perception', () => {
  it('is wired', () => {
    const db = world();
    expect(addSkill(db, 'u1', 'perception', 1)).toBe(11);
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

  it('takes a chosen id, or a typed name of someone here (any case)', () => {
    const db = world();
    expect(findTarget(db, 'u1', 'u2')).toBe('u2');
    expect(findTarget(db, 'u1', 'vael')).toBe('u2');
    expect(findTarget(db, 'u1', '  VAEL ')).toBe('u2');
    expect(findTarget(db, 'u1', 'Nobody')).toBeNull();
  });
});
