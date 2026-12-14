import { describe, expect, it } from 'vitest';
import { romanceWord, statesYoung } from './young.js';

describe('statesYoung', () => {
  it('finds a stated age under 18, in digits or words', () => {
    for (const bio of [
      'Twelve years old, the youngest stowaway on Retaw.',
      'A 15-year-old apprentice at the Refinery.',
      'She is 9 yrs old.',
      'Kestrel, aged 16, fixes engines.',
      'Age: 14. Loves ships.',
      'A seventeen year old runner.',
      '13 yo deckhand.',
      'Fourteen-year-old courier.',
    ]) expect(statesYoung(bio), bio).not.toBeNull();
  });

  it('finds the words that make the character young', () => {
    for (const bio of [
      'A teenager who runs messages on the docks.',
      'Still a kid, really.',
      'Just a child, lost in the market.',
      'An adolescent mechanic.',
      'Underage and unafraid.',
      'A teen pilot with a temper.',
      'Little girl with a big wrench.',
      'Is a minor, legally speaking.',
    ]) expect(statesYoung(bio), bio).not.toBeNull();
  });

  it('leaves adults alone, including parents, old scars and other numbers', () => {
    for (const bio of [
      'Served 10 years in the militia.',
      'A former freighter pilot, 34 years old.',
      'Has a child on Retaw and two kids in school.',
      'Raising a teenage son alone.',
      'A minor noble of Relaah.',
      'Lost her child in the war.',
      'Aged whisky is her one vice.',
      'Has a 5 year old daughter.',
      'Child of the stars, born on a freighter, now a grown captain.',
      'Kept 12 crates of old parts.',
    ]) expect(statesYoung(bio), bio).toBeNull();
  });
});

describe('romanceWord', () => {
  it('finds romantic or flirtatious acts', () => {
    for (const text of ['blow Vael a kiss', 'kiss Vael', 'flirt with Vael', 'wink at vael', 'cuddle up to Vael', 'ask Vael on a date', 'hold hands with Vael', 'tell Vael I love her'])
      expect(romanceWord(text), text).not.toBeNull();
  });

  it('leaves friendly acts alone', () => {
    for (const text of ['hug Vael goodbye', 'wave at Vael', 'give Vael some water', 'high-five Vael', 'tell Vael a joke', 'update the dates on the manifest'])
      expect(romanceWord(text), text).toBeNull();
  });
});
