import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayerNarrationLanguage } from '../db/repositories/players.js';
import { setServerLanguage } from '../ai/style.js';
import { chooseOwnLanguage, languageChoices, ownLanguageNote, SERVER_DEFAULT } from './languageChoice.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'p1', characterName: 'Kestrel', species: 'human', locationId: null, now: 0 });
  return db;
}

describe('languageChoices (autocomplete)', () => {
  it('lists languages matching what was typed, at most 25, the server default first for players', () => {
    expect(languageChoices('')).toHaveLength(25);
    expect(languageChoices('', { withDefault: true })[0]).toEqual({ name: 'Server default (follow the server)', value: SERVER_DEFAULT });
    expect(languageChoices('span')).toEqual([{ name: 'Spanish', value: 'Spanish' }]);
    // Names that start with what was typed come first.
    expect(languageChoices('ENG').map((c) => c.value)).toEqual(['English', 'Bengali']);
    expect(languageChoices('span', { withDefault: true }).map((c) => c.value)).toEqual(['Spanish']);
    expect(languageChoices('def', { withDefault: true }).map((c) => c.value)).toEqual([SERVER_DEFAULT]);
    expect(languageChoices('klingon')).toEqual([]);
  });
});

describe("a player's own language", () => {
  it("sets a listed language, English included, or goes back to the server's", () => {
    const db = setup();
    setServerLanguage(db, 'Spanish');
    expect(chooseOwnLanguage(db, 'p1', 'french')).toEqual({ ok: true, note: 'Your narration language: French (your choice).' });
    expect(getPlayerNarrationLanguage(db, 'p1')).toBe('French');
    expect(chooseOwnLanguage(db, 'p1', 'English')).toEqual({ ok: true, note: 'Your narration language: English (your choice).' });
    expect(chooseOwnLanguage(db, 'p1', SERVER_DEFAULT)).toEqual({ ok: true, note: "Your narration language: Spanish (this server's)." });
    // Typed rather than picked, the label works too.
    chooseOwnLanguage(db, 'p1', 'French');
    expect(chooseOwnLanguage(db, 'p1', ' Server default ').ok).toBe(true);
    expect(getPlayerNarrationLanguage(db, 'p1')).toBeNull();
  });

  it('refuses a language not on the list and keeps the old choice', () => {
    const db = setup();
    chooseOwnLanguage(db, 'p1', 'German');
    const r = chooseOwnLanguage(db, 'p1', 'Russian');
    expect(r.ok).toBe(false);
    expect(r.note).toMatch(/^"Russian" isn't a language the narrator can use/);
    expect(getPlayerNarrationLanguage(db, 'p1')).toBe('German');
  });

  it("notes the language in use: the player's own, else the server's", () => {
    const db = setup();
    expect(ownLanguageNote(db, 'p1')).toBe("Your narration language: English (this server's).");
    chooseOwnLanguage(db, 'p1', 'Japanese');
    expect(ownLanguageNote(db, 'p1')).toBe('Your narration language: Japanese (your choice).');
  });
});
