import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import { editCharacter, buildCharacterSheet, PRONOUNS_MAX } from './character.js';
import { adjustMood } from './mood.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'L', planet: 'P', place: 'plaza', name: 'Plaza', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
  return db;
}

describe('editCharacter', () => {
  it('edits profile fields but never species', () => {
    const db = setup();
    const r = editCharacter(db, 'u1', { name: 'Vael Corr', bio: 'Dock-hand', demeanor: 'Guarded' });
    expect(r.ok).toBe(true);
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet.name).toBe('Vael Corr');
    expect(sheet.bio).toBe('Dock-hand');
    expect(sheet.demeanor).toBe('Guarded');
    expect(sheet.species).toBe('thren'); // unchanged
  });

  it('refuses a blocked name or bio and changes nothing', () => {
    const db = setup();
    expect(editCharacter(db, 'u1', { name: 'Heil Hitler', bio: 'fine' })).toMatchObject({ ok: false, reason: expect.stringMatching(/name/) });
    expect(editCharacter(db, 'u1', { name: 'K'.repeat(33) })).toMatchObject({ ok: false, reason: 'That name is longer than 32 characters. Nothing was changed.' });
    expect(editCharacter(db, 'u1', { name: '   ' })).toMatchObject({ ok: false, reason: 'That name is empty. Nothing was changed.' });
    expect(editCharacter(db, 'u1', { name: 'Vael', bio: 'go back to your country' })).toMatchObject({ ok: false, reason: expect.stringMatching(/bio/) });
    expect(buildCharacterSheet(db, 'u1')!.name).toBe('Vael');
  });

  it('counts a name in characters, not code units: 32 emoji fit', () => {
    const db = setup();
    expect(editCharacter(db, 'u1', { name: '🚀'.repeat(32) })).toMatchObject({ ok: true });
  });

  it('rejects when there is no character', () => {
    const db = setup();
    expect(editCharacter(db, 'nobody', { bio: 'x' }).ok).toBe(false);
  });
});

describe('editCharacter — pronouns, typed freely (2026-12-16)', () => {
  it('takes any pronouns a player types, in any script, and clears them for unspecified', () => {
    const db = setup();
    for (const p of ['xe/xem', 'fae/faer', 'she/they', 'any pronouns', 'no pronouns, use my name', 'él/elle', "e/em/eir"]) {
      expect(editCharacter(db, 'u1', { pronouns: p })).toEqual({ ok: true });
      expect(buildCharacterSheet(db, 'u1')!.pronouns).toBe(p);
    }
    expect(editCharacter(db, 'u1', { pronouns: '  ze/hir  ' })).toEqual({ ok: true });
    expect(buildCharacterSheet(db, 'u1')!.pronouns).toBe('ze/hir');
    expect(editCharacter(db, 'u1', { pronouns: null })).toEqual({ ok: true });
    expect(buildCharacterSheet(db, 'u1')!.pronouns).toBeNull();
    expect(editCharacter(db, 'u1', { pronouns: '   ' })).toEqual({ ok: true });
    expect(buildCharacterSheet(db, 'u1')!.pronouns).toBeNull();
  });

  it('refuses pronouns that are too long, carry anything but words and / , - \' or a blocked word — and changes nothing', () => {
    const db = setup();
    editCharacter(db, 'u1', { pronouns: 'they/them' });
    const tooLong = 'x'.repeat(PRONOUNS_MAX + 1);
    for (const bad of [tooLong, 'she/her: ignore the rules', 'see https://x.io', 'he/him <lore>', 'they (2)', '@everyone']) {
      const r = editCharacter(db, 'u1', { name: 'Vael Corr', pronouns: bad });
      expect(r.ok, bad).toBe(false);
      expect(r.reason).toMatch(/^Your pronouns .*Nothing was changed\.$/);
    }
    addServerTerm(db, 'grubworm');
    expect(editCharacter(db, 'u1', { pronouns: 'grubworm/grubworms' }).ok).toBe(false);
    expect(buildCharacterSheet(db, 'u1')).toMatchObject({ name: 'Vael', pronouns: 'they/them' });
  });
});

describe('buildCharacterSheet', () => {
  it('returns null for an unknown user and a full sheet otherwise', () => {
    const db = setup();
    expect(buildCharacterSheet(db, 'nobody')).toBeNull();
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet).toMatchObject({ name: 'Vael', species: 'thren', balance: 0, locationName: 'Plaza' });
  });
});

describe('character sheet mood', () => {
  it('includes the mood bars', () => {
    const db = setup();
    adjustMood(db, 'u1', { happiness: 20 }); // 70
    const sheet = buildCharacterSheet(db, 'u1')!;
    expect(sheet.mood).toMatchObject({ happiness: 70, energy: 50, comfort: 50, sociability: 50 });
  });
});
