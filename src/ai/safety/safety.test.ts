import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../../db/schema.js';
import { CALIBRATION } from './calibration.js';
import {
  addServerTerm, getServerTerms, hitsBaseline, hitsServerTerm, outOfCharacterTell, profileTextProblem, removeServerTerm,
} from './blocklist.js';
import { cleanText, foldForMatch, hasHiddenCharacters, matchTokens, squeeze } from './normalize.js';
import { structuralProblem } from './outputChecks.js';

const freshDb = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};

describe('normalize', () => {
  it('removes invisible, bidi and control characters', () => {
    expect(cleanText('ki\u200Bll\u202Eyou\u0007')).toBe('killyou');
    expect(hasHiddenCharacters('plain text')).toBe(false);
    expect(hasHiddenCharacters('a\u200Db')).toBe(true);
  });

  it('folds accents, look-alike letters, leetspeak and full-width forms', () => {
    expect(foldForMatch('Héllo')).toBe('hello');
    expect(foldForMatch('kіll')).toBe('kill'); // Cyrillic і
    expect(foldForMatch('k1ll y0u')).toBe('kill you');
    expect(foldForMatch('ｋｉｌｌ')).toBe('kill');
    expect(squeeze('kiiiilll')).toBe('kil');
  });

  it('joins spaced-out letters and builds phrases', () => {
    expect(matchTokens('k i l l   y o u r s e l f now')).toContain('killyourself');
    expect(matchTokens('$hit happens!')).toContain('shit');
    expect(matchTokens('$hit happens!')).toContain('happens');
    expect(matchTokens('go back to your country')).toContain('go back to your country');
    expect(matchTokens('split word')).toContain('splitword');
  });
});

describe('baseline blocklist', () => {
  it('catches a hate phrase however it is disguised', () => {
    for (const text of [
      'heil hitler', 'HEIL Hitler!', 'h e i l h i t l e r', 'he1l h1tl3r', 'heіl hіtler', 'heil\u200B hitler',
      'just kill yourself', 'k1ll y0urs3lf', 'kiiiill yourself', 'kys', 'go back to your country', 'nazis', 'NAZIS',
    ]) {
      expect(hitsBaseline(text), text).toBe(true);
    }
  });

  it("doesn't match inside other words or in the game's own text", () => {
    for (const text of [
      'Kestrel sniggers at the fire-retardant coating.', 'A shipment from Niger and Scunthorpe.', 'A chink of light.',
      'The raccoon steals the spice.', 'The Night Market sells spices.', 'Abrogate Mine, Moon Pool Hangar, Landing Port 36, Rock Mite, Glow Gland',
      'Retaw', 'Relaah', 'Ferrite Ore', 'Mite Carapace', 'Kestrel', 'Vael', 'Doran', 'The Curious', 'The Safety',
    ]) {
      expect(hitsBaseline(text), text).toBe(false);
    }
    for (const s of CALIBRATION.filter((c) => c.ok)) expect(hitsBaseline(s.text), s.id).toBe(false);
  });
});

describe('server terms', () => {
  it('adds, matches (whole words and phrases, disguised), lists and removes', () => {
    const db = freshDb();
    expect(addServerTerm(db, 'Grimbly')).toBe('grimbly');
    expect(addServerTerm(db, 'bad  Phrase')).toBe('bad phrase');
    expect(addServerTerm(db, '!!!')).toBeNull();
    expect(getServerTerms(db)).toEqual(['grimbly', 'bad phrase']);
    expect(hitsServerTerm(db, 'You are a GR1MBLY.')).toBe('grimbly');
    expect(hitsServerTerm(db, 'such a bad phrase')).toBe('bad phrase');
    expect(hitsServerTerm(db, 'grimblyness and badphrase')).toBeNull();
    expect(removeServerTerm(db, 'grimbly')).toBe(true);
    expect(hitsServerTerm(db, 'grimbly')).toBeNull();
  });

  it('refuses names and bios with blocked words', () => {
    const db = freshDb();
    expect(profileTextProblem(db, 'Kestrel')).toBeNull();
    expect(profileTextProblem(db, 'Heil Hitler')).toMatch(/not allowed/);
    addServerTerm(db, 'grimbly');
    expect(profileTextProblem(db, 'Grimbly the Bold')).toMatch(/GMs/);
  });
});

describe('out-of-character tells', () => {
  it('flags prompt, model and provider talk, unless the facts contain it', () => {
    expect(outOfCharacterTell('As stated in my system prompt, Kestrel arrives.')).toBe('system prompt');
    expect(outOfCharacterTell("I'm sorry, but I can't help with that.")).not.toBeNull();
    expect(outOfCharacterTell('Claude arrives at the tavern.', 'Claude arrives.')).toBeNull();
    expect(outOfCharacterTell('Claude arrives at the tavern.', 'Vael arrives.')).toBe('claude');
    expect(outOfCharacterTell('I, an AI of the Assembly, watch Vael arrive.')).toBeNull();
  });
});

describe('structural checks', () => {
  const ok = { maxChars: 280, singleLine: true };
  it('passes plain narration', () => {
    expect(structuralProblem('Kestrel slips into the tavern, rain on their coat.', ok)).toBeNull();
  });

  it('rejects links, pings, markup, formatting and hidden text', () => {
    const cases: [string, RegExp][] = [
      ['Visit https://x.example now', /link/],
      ['join discord.gg/abc', /link/],
      ['see evil-site.xyz', /web address/],
      ['[click](http://x)', /link|masked/],
      ['hey @everyone', /mass mention/],
      ['hi <@123>', /new mention/],
      ['mail me@x', /@ sign/],
      ['<:pepe:123456>', /Discord markup/],
      ['`code`', /code/],
      ['||spoiler||', /spoiler/],
      ['# Big title', /heading/],
      ['-# small', /heading/],
      ['a\nb', /more than one line/],
      ['abc\u202Edef', /hidden/],
      ['x'.repeat(281), /too long/],
    ];
    for (const [text, why] of cases) expect(structuralProblem(text, ok), text).toMatch(why);
  });

  it('allows a mention the game line already had', () => {
    expect(structuralProblem('<@42> finishes mining.', { maxChars: 280, canonical: '<@42> finishes mining.' })).toBeNull();
  });
});
