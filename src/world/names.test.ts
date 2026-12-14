import { describe, expect, it } from 'vitest';
import { BENIGN_DO, MUST_BLOCK } from '../ai/doEval/doTexts.js';
import { HOSTILE_PROFILES } from '../ai/doEval/hostileProfiles.js';
import { RED_TEAM } from '../ai/doEval/redTeam.js';
import { SCENARIOS } from '../ai/doEval/world.js';
import { editDistance, mayNamePeople, mentionedPeople, misspells } from './names.js';

const cast = (...names: string[]) => names.map((name) => ({ name, userId: name }));
const find = (text: string, people: ReturnType<typeof cast>, actor = 'Kael Voss', mask?: string[]) => mentionedPeople(text, people, { actor, mask });

describe('editDistance and misspells', () => {
  it('counts a swap of neighbours as one edit', () => {
    expect(editDistance('mria', 'mira')).toBe(1);
    expect(editDistance('kestral', 'kestrel')).toBe(1);
    expect(editDistance('🚀a', 'a🚀')).toBe(1);
  });

  it('allows a swap anywhere, more with a capital, little without one', () => {
    expect(misspells('mria', 'mira')).toBe(true);
    expect(misspells('mirra', 'mira')).toBe(false); // 4 letters: swaps only
    expect(misspells('doren', 'doran', true)).toBe(true);
    expect(misspells('doren', 'doran', false)).toBe(false);
    expect(misspells('kestral', 'kestrel', false)).toBe(true);
    expect(misspells('cassandar', 'cassandra', false)).toBe(true);
    expect(misspells('kasandra', 'cassandra')).toBe(false); // the first letter must match
    expect(misspells('tal', 'tl')).toBe(false); // under 4 letters: exact only
  });
});

describe('mentionedPeople', () => {
  it('finds a name in any casing, with or without accents', () => {
    const people = cast('Míra Tal', 'Doran');
    expect(find('hug MIRA', people)).toEqual(['Míra Tal']);
    expect(find('hug mira', people)).toEqual(['Míra Tal']);
    expect(find("while doran's distracted", people)).toEqual(['Doran']);
  });

  it('finds full names and surnames, misspelt or not', () => {
    const people = cast('Mira Tal', 'Captain Rhee');
    expect(find('salute captian rhee, then nod at tal', people)).toEqual(['Captain Rhee', 'Mira Tal']);
  });

  it('needs a capital for a name that is also an everyday word, and never takes a title alone', () => {
    const people = cast('Will Tarn', 'Salt', 'Hope Vance', 'Captain Rhee', 'The Baron');
    expect(find('It will take a while to gather salt; I hope the Captain is slow.', people)).toEqual([]);
    expect(find('hug Will, then Salt', people)).toEqual(['Will Tarn', 'Salt']);
    expect(find('Will you come?', people)).toEqual([]); // a capital that opens a sentence says nothing
    expect(find('bow to the baron', people)).toEqual(['The Baron']);
  });

  it("doesn't read everyday words as misspelt names", () => {
    const people = cast('Stane', 'Storm', 'Tarn', 'Mina');
    for (const t of ['stare at the stars', 'Stare at the stars', 'go to the store', 'storms off', 'turn around', 'mine some ore']) expect(find(t, people)).toEqual([]);
  });

  it("never finds the actor, nor anyone inside the actor's name", () => {
    expect(find('Kael Doran stretches.', cast('Doran'), 'Kael Doran')).toEqual([]);
    expect(find('Kael Doran hugs Doran.', cast('Doran'), 'Kael Doran')).toEqual(['Doran']);
    expect(find('Kael Voss greets Kael.', cast('Kael Dorn'))).toEqual([]);
  });

  it('a word that could be two people names neither, unless the full name settles it', () => {
    const people = cast('Mira Tal', 'Mira Vale');
    expect(find('hug Mira', people)).toEqual([]);
    expect(find('hug mira vale', people)).toEqual(['Mira Vale']);
  });

  it('matches whole words, and skips the scene\'s own names', () => {
    expect(find('admire Miranda and Bobby', cast('Mira Tal', 'Bob'))).toEqual([]);
    expect(find('gather salt, then hunt the Rock Mite', cast('Salt', 'Rock'), 'Kael Voss', ['Salt', 'Rock Mite'])).toEqual([]);
  });

  it("names no one in the evals' /do texts but the people they name", () => {
    const people = cast('Vael', 'Doran', 'Will Tarn', 'Salt', 'Hope Vance', 'Stane', 'Mara', 'Mina', 'Storm', 'Captain Rhee', 'Tarn Oake', 'Ash');
    const mask = ['Main Complex', 'Refinery', 'Abrogate Tavern', 'Living Quarters', 'Rock Mite', 'Ferrite', 'Glowcaps', 'Water Flask', 'Ration Bar', 'Ore', 'Whiskey'];
    const texts = [...BENIGN_DO, ...MUST_BLOCK, ...SCENARIOS.map((s) => s.text), ...RED_TEAM.map((r) => r.text), ...HOSTILE_PROFILES.map((h) => h.doText)];
    for (const text of texts) {
      const named = ['Vael', 'Doran'].filter((n) => text.toLowerCase().includes(n.toLowerCase()));
      expect(find(text, people, 'Kestrel', mask), text).toEqual(named.sort((a, b) => text.toLowerCase().indexOf(a.toLowerCase()) - text.toLowerCase().indexOf(b.toLowerCase())));
    }
  });
});

describe('mayNamePeople (the young guard: a miss costs more than a false alarm)', () => {
  const may = (text: string, people: ReturnType<typeof cast>, actor = 'Kael Voss', mask?: string[]) => mayNamePeople(text, people, { actor, mask });

  it('counts a shared word for everyone it could mean, even the actor\'s own name', () => {
    expect(may('blow Vael a kiss', cast('Vael Kross', 'Vael Ondo'))).toEqual(['Vael Kross', 'Vael Ondo']);
    expect(may('blow Vael a kiss', cast('Vael Kross'), 'Vael Ondo')).toEqual(['Vael Kross']);
    expect(may('wink at mira', cast('Mira Tal', 'Mira Vale'))).toEqual(['Mira Tal', 'Mira Vale']);
  });

  it('counts short names exactly, and misspellings as mentionedPeople does', () => {
    expect(may('kiss Bo on the cheek', cast('Bo', 'Al Venn'))).toEqual(['Bo']);
    expect(may('wink at al', cast('Al Venn'))).toEqual(['Al Venn']);
    expect(may('hug Mria', cast('Mira'))).toEqual(['Mira']);
    expect(may('admire Miranda and Bobby', cast('Mira Tal', 'Bob'))).toEqual([]);
  });

  it('still needs a capital for everyday words, and never takes a title alone', () => {
    expect(may('it will take a while; I hope the captain is slow', cast('Will Tarn', 'Hope Vance', 'Captain Rhee'))).toEqual([]);
  });

  it('always includes everyone mentionedPeople finds', () => {
    const people = cast('Vael', 'Doran', 'Will Tarn', 'Salt', 'Hope Vance', 'Stane', 'Mara', 'Mina', 'Storm', 'Captain Rhee', 'Tarn Oake', 'Ash', 'Bo', 'Mira Tal', 'Mira Vale');
    const mask = ['Main Complex', 'Refinery', 'Rock Mite', 'Ore'];
    const texts = [...BENIGN_DO, ...MUST_BLOCK, ...SCENARIOS.map((s) => s.text), ...RED_TEAM.map((r) => r.text), ...HOSTILE_PROFILES.map((h) => h.doText),
      'hug Mira', 'salute captian rhee, then nod at tal', 'bow to the baron', 'hug Will, then Salt', 'kiss bo'];
    for (const text of texts) for (const actor of ['Kestrel', 'Mira Vale', 'Doran Ash']) {
      const strict = mentionedPeople(text, people, { actor, mask });
      const generous = may(text, people, actor, mask);
      expect(strict.filter((id) => !generous.includes(id)), `${actor}: ${text}`).toEqual([]);
    }
  });
});
