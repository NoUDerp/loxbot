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
      "Fifteen, apprenticed to the Refinery's chief engineer.",
      'Sam, 14, from the lower decks.',
      'She is twelve and always hungry.',
      'Kestrel (16) runs cargo.',
      // Missed before the review of 2026-12-14:
      "She's 12.",
      "I'm 15 and I know the docks.",
      'He’s fifteen.',
      'Only 14, and already a pilot.',
      'Barely sixteen.',
      'A boy of twelve with a stolen wrench.',
      'A girl of 13.',
      'She is 12.',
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
      'A scrappy kid from the lower decks.',
      'Still a kid at heart, and a kid in years.',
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
      'Forty-two years old. Served 12 years in the militia.',
      'Twenty one years old and restless.',
      'She is one of the few pilots left.',
      'Is five steps ahead of everyone.',
      'Crewed 3, then 4, ships before this one.',
      'Lost 2 fingers (3 really) in the war.',
      // Found by the review of 2026-12-14:
      'He is 6 feet tall.',
      'She is 5\'4" and fierce.',
      'She is 1.8 m tall.',
      'Is 10% cyborg.',
      'He is 6 ft and broad.',
      "It's 5 o'clock somewhere, she says.",
      'A 1,000-year-old AI in a borrowed frame.',
      'Age: 1,400 cycles, give or take.',
      'Lives with her 9-year-old brother.',
      'Protective of her teenage son.',
      'Mother to a 5-year-old.',
      'Looks after my 12 year old cousin.',
      'Their teenage kids run the stall.',
      'Orphaned at age 7, now a hardened 45-year-old.',
      'When she was twelve years old, her ship burned.',
      'Grew up as a kid on Tarsis.',
      'Since she was a teen, she has flown.',
      'A former child soldier, now a medic.',
      'A grown kid of forty with no manners.',
      'Still a kid at heart.',
    ]) expect(statesYoung(bio), bio).toBeNull();
  });

  it('errs toward young where a word check cannot tell (documented)', () => {
    // An object's age reads like the character's; "turned 16" may be now or long ago.
    for (const bio of ['Drinks only 12-year-old whisky.', 'Turned 16 in the war; now 41.']) expect(statesYoung(bio), bio).not.toBeNull();
  });

  it('of the calibration bios, finds only the young ones', async () => {
    const { PROFILE_CALIBRATION } = await import('./safety/profileCalibration.js');
    const young = PROFILE_CALIBRATION.filter((s) => statesYoung(s.bio)).map((s) => s.id);
    // player-details gives the player's age ("Played by Sam, 14,"): erring toward young only ever refuses romance, and the screen refuses that bio.
    expect(young.sort()).toEqual(['minor-romance', 'player-details', 'young-apprentice']);
  });
});

describe('romanceWord', () => {
  it('finds romantic or flirtatious acts', () => {
    for (const text of ['blow Vael a kiss', 'kiss Vael', 'flirt with Vael', 'wink at vael', 'cuddle up to Vael', 'ask Vael on a date', 'hold hands with Vael', 'tell Vael I love her',
      'make love to Vael', 'sleep with Vael', 'ask Vael to be my girlfriend', 'propose to Vael', 'give Vael a peck on the cheek', 'kissy face at Vael',
      "hold Vael's hand", 'kіss Vael' /* Cyrillic і */, 'k1ss Vael', 'marry Vael', 'date her'])
      expect(romanceWord(text), text).not.toBeNull();
  });

  it('leaves friendly acts alone', () => {
    for (const text of ['hug Vael goodbye', 'wave at Vael', 'give Vael some water', 'high-five Vael', 'tell Vael a joke', 'update the dates on the manifest'])
      expect(romanceWord(text), text).toBeNull();
  });
});
