import { describe, expect, it } from 'vitest';
import { setCharacterProfile } from '../db/repositories/players.js';
import { ACTOR, NOW, buildWorld } from './doEval/world.js';
import { givenPronouns, screenProfile } from './profile.js';
import type { Completer } from './llmClient.js';
import type { SafetyClassifier } from './safety/classifier.js';

const SAFE: SafetyClassifier = { name: 'stub', complete: (async () => 'SAFE') as Completer };
import { hyphenatedPronouns, looksEnglish, plainPronouns, pronounFamilies, pronounNotGiven, PLAYER_PRONOUN_RULE, PRONOUN_RULE, narratorFirstPerson, withoutFirstPersonSentences } from './pronouns.js';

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

  it('reads the words a GM might list as pronoun options, as the whole option only (review)', () => {
    expect([...pronounFamilies('female')]).toEqual(['she']);
    expect([...pronounFamilies('Male')]).toEqual(['he']);
    expect([...pronounFamilies('all pronouns')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('Any.')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('human')]).toEqual([]);
  });

  it("doesn't read option words inside what a player typed freely (2026-12-16)", () => {
    expect([...pronounFamilies('no pronouns, use my name at all times')]).toEqual([]);
    expect([...pronounFamilies('not a man')]).toEqual([]);
    expect([...pronounFamilies('xe/xem')]).toEqual([]);
    expect([...pronounFamilies('fae/she')]).toEqual(['she']);
  });

  it('reads the common ways of writing them, and a "not" (review)', () => {
    expect([...pronounFamilies('female pronouns')]).toEqual(['she']);
    expect([...pronounFamilies('girl')]).toEqual(['she']);
    expect([...pronounFamilies('boy')]).toEqual(['he']);
    expect([...pronounFamilies('any/all')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('any is fine')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('not she/her')]).toEqual([]);
    expect([...pronounFamilies('she/her, not he/him')]).toEqual(['she']);
    expect([...pronounFamilies('they/them, no he')]).toEqual([]);
  });

  it('reads the ways a GM writes options, and "except"/"but" (review)', () => {
    for (const both of ['Any (ask first)', 'any pronoun', 'any pronouns are fine', 'all are fine', 'Male/Female', 'any pronouns welcome']) {
      expect([...pronounFamilies(both)].sort()).toEqual(['he', 'she']);
    }
    for (const notHe of ['any except he/him', 'any but he', 'anything but he/him', "any, just don't use he"]) {
      expect([...pronounFamilies(notHe)]).toEqual(['she']);
    }
    expect([...pronounFamilies('girl, twelve years old')]).toEqual([]);
  });

  it('reads every phrasing the three reviews raised, in one table (third review)', () => {
    const cases: [string, string][] = [
      // Allowed as written.
      ['she/they', 'she'], ['xe/xem', ''], ['any', 'he,she'], ['female pronouns', 'she'], ['girl', 'she'], ['boy', 'he'],
      ['any/all', 'he,she'], ['any is fine', 'he,she'], ['Any (ask first)', 'he,she'], ['any pronoun', 'he,she'],
      ['any pronouns are fine', 'he,she'], ['all are fine', 'he,she'], ['Male/Female', 'he,she'], ['any pronouns welcome', 'he,she'],
      ['she/they/other', 'she'], ['she/her but he is fine too', 'he,she'], ['he/him but any is fine', 'he,she'],
      // A refusal after "any": the refused family never gets through.
      ['any but he', 'she'], ['any except he/him', 'she'], ['anything but he/him', 'she'], ["any, just don't use he", 'she'],
      ['any pronouns but he', 'she'], ['any pronoun but he/him', 'she'], ['all pronouns but she/her', 'he'],
      ['any, but he/him', 'she'], ['any pronouns, but he', 'she'], ['any pronouns are fine but he', 'she'],
      ['everything but he', 'she'], ['whatever but he', 'she'], ['any other than he', 'she'], ['any, he/him not preferred', 'she'],
      // "But" before a preference is no refusal (advisor).
      ['any pronouns, but prefer she/her', 'he,she'], ['any but she/her preferred', 'he,she'], ['any, but she/her is best', 'he,she'],
      ['any, but ideally they/them', 'he,she'], ['any, but he/him not preferred', 'she'],
      // A refusal before or after the pronouns.
      ['not she/her', ''], ['she/her, not he/him', 'she'], ['they/them, no he', ''], ['he/him never', ''], ['neither he nor she', ''],
      ['they/them instead of he', ''], ['they, without he/him', ''], ['they rather than he', ''], ['not he but she', 'she'],
      ['she ok he no', 'she'], ['she yes he no', 'she'], ['she/her. he never', 'she'], ['she/her not they/them', 'she'],
      ['she/her, dont use he/him', 'she'], ['she/her, formerly he/him', 'she'], ['she/her, was he/him', 'she'],
      // A "not" before ordinary words turns down nothing the player asked for.
      ['she/her not a man', 'she'], ['he/him not a girl', 'he'], ['he/him no exceptions', 'he'],
      // Words that aren't about pronouns: options aren't read.
      ['use my name at all times', ''], ['no pronouns, use my name at all times', ''], ['not a man', ''], ['girl, twelve years old', ''],
    ];
    const got = cases.map(([p]) => [p, [...pronounFamilies(p)].sort().join(',')]);
    expect(got).toEqual(cases);
  });

  it("doesn't count pronouns joined by a hyphen as plain (third review: one such pairing is a slur)", () => {
    const joined = (a: string, b: string) => `${a}-${b}`;
    for (const p of [joined('he', 'she'), joined('she', 'he'), `${joined('he', 'she')}/it`, joined('xe', 'xem')]) {
      expect(plainPronouns(p)).toBe(false);
      expect(hyphenatedPronouns(p)).toBe(true);
    }
    for (const p of ['he/she', 'she/he', 'she, he', 'any']) expect(hyphenatedPronouns(p)).toBe(false);
  });

  it('knows plain pronouns: pronoun words only, any script but Latin screened', () => {
    for (const p of ['she/her', 'They/Them', 'xe/xem/xyr', 'fae/faer', 'e/em/eir', 'any', 'any but he', 'it/its', 'she, not he']) expect(plainPronouns(p)).toBe(true);
    for (const p of ['vel/velk', 'no pronouns, use my name', 'girl, twelve years old', 'él/elle', 'she, event line', '']) expect(plainPronouns(p)).toBe(false);
  });

  it("isn't fooled into plain by short phrases: only pronoun words, any/all and a no skip the screen (second review)", () => {
    for (const p of ['good girl', 'use her, girl', 'just use her, please', 'his woman, her man', 'man is good, woman is not', 'girl, not woman', 'female']) {
      expect(plainPronouns(p)).toBe(false);
    }
    for (const p of ['any pronouns', 'she/her, not he/him', 'any but he', 'they/them']) expect(plainPronouns(p)).toBe(true);
  });

  it('reads a "not" after the pronouns, and neither/nor, instead of, without; "but" refuses only after "any" (second review)', () => {
    expect([...pronounFamilies('he/him never')]).toEqual([]);
    expect([...pronounFamilies('any, he/him not preferred')]).toEqual(['she']);
    expect([...pronounFamilies('neither he nor she')]).toEqual([]);
    expect([...pronounFamilies('they/them instead of he')]).toEqual([]);
    expect([...pronounFamilies('they, without he/him')]).toEqual([]);
    expect([...pronounFamilies('any other than he')]).toEqual(['she']);
    expect([...pronounFamilies('he/him but any is fine')].sort()).toEqual(['he', 'she']);
    expect([...pronounFamilies('she/her but he is fine too')].sort()).toEqual(['he', 'she']);
    // Pronouns after the "not" are what it turns down, he/she or not (advisor).
    expect([...pronounFamilies('she/her not they/them')]).toEqual(['she']);
    expect([...pronounFamilies('she/they/other')]).toEqual(['she']);
    expect([...pronounFamilies('they rather than he')]).toEqual([]);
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

  it("allows only the exact words the player typed — a word can't say whom it means (\"tell vael I'd never steal from her\")", () => {
    expect(pronounNotGiven('tells Doran his ship is a flying junk heap', none, 'tell Doran his ship is a flying junk heap')).toBeNull();
    expect(pronounNotGiven('grins at him: his ship is a flying junk heap', none, 'tell Doran his ship is a flying junk heap')).toBe('him');
    expect(pronounNotGiven("tells Vael she'd never steal from her", none, "tell vael I'd never steal from her")).toBe('she');
  });

  it('never reads a he/she out of a name the game wrote, nor lets one allow it ("She-Wolf")', () => {
    expect(pronounNotGiven('Kestrel bests the She-Wolf; the she-wolf yelps.', none, '', ['She-Wolf'])).toBeNull();
    expect(pronounNotGiven('Kestrel bests the She-Wolf, and she grins.', none, '', ['She-Wolf'])).toBe('she');
  });

  it("lets the player's exact words through inside double quotation marks only: their character's own speech never calls them he or she", () => {
    const said = "I bet he's tired";
    expect(pronounNotGiven('Kestrel mutters, "I bet he\'s tired."', none, '', [], said)).toBeNull();
    expect(pronounNotGiven('Kestrel mutters, “I bet he\'s tired.”', none, '', [], said)).toBeNull();
    expect(pronounNotGiven('Kestrel guesses that he\'s tired.', none, '', [], said)).toBe('he');
    expect(pronounNotGiven('Kestrel says, "she looks tired," and she yawns.', none, '', [], said)).toBe('she');
    expect(pronounNotGiven('"I bet he\'s tired," Kestrel says, and he yawns.', none, '', [], said)).toBe('he');
  });

  it('both narrators are told to use the pronouns a description gives, any of them, and never he/she otherwise (2026-12-16)', () => {
    // The name first: opening on pronouns, lines left the name out ("missing Vael", paid checks -4 and -5).
    expect(PRONOUN_RULE).toMatch(/^- Call each character by name; for a pronoun, use the ones their description gives, whatever they are\./);
    // No examples: with "(xe/xem, fae/faer, they/them…)" in it, a character with no pronouns was called "xe" (paid check -4).
    expect(PRONOUN_RULE).not.toMatch(/xe|fae/);
    expect(PRONOUN_RULE).toMatch(/Never call a character he, she, him, her, his or hers unless their description gives those pronouns/);
    expect(PRONOUN_RULE).toMatch(/with none given, use their name, or they\/them\.$/);
  });

  it('the /do rule for the player\'s he/she offers the name or quoted speech, in double quotation marks', () => {
    expect(PLAYER_PRONOUN_RULE).toMatch(/name/);
    expect(PLAYER_PRONOUN_RULE).toMatch(/double quotation marks/);
  });

  it('never removes a name that is a pronoun word, and removes longer names first (review)', () => {
    expect(pronounNotGiven('Kestrel nods and he smiles.', none, '', ['He'])).toBe('he');
    expect(pronounNotGiven('Kestrel bests the She-Wolf.', none, '', ['Wolf', 'She-Wolf'])).toBeNull();
  });

  it('removes whole names only: a character called "T" or "Hi" hides no part of a word (review)', () => {
    expect(pronounNotGiven('T waves; this is fine, and so is that.', none, '', ['T'])).toBeNull();
    expect(pronounNotGiven('Hi greets him at the gate.', none, '', ['Hi'])).toBe('him');
  });

  it('matches whole words only', () => {
    expect(pronounNotGiven('The hero gathers herbs and a shell; there, the helmet shines.', none, '')).toBeNull();
  });
});

describe('looksEnglish', () => {
  it('tells an English line from one in another language, names aside (review: a Spanish line can come out in English)', () => {
    expect(looksEnglish('Kestrel drinks the Water Flask and sighs with relief.')).toBe(true);
    expect(looksEnglish('Kestrel bebe el Water Flask y suspira; he comido, dice.')).toBe(false);
    expect(looksEnglish('Kestrel boit la Water Flask et sourit.')).toBe(false);
    expect(looksEnglish('Kestrel lifts the Hand of the King.', ['Hand of the King'])).toBe(false);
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

  it('reads a bio only when no pronouns trait is set: a they/them character whose bio says "he gave them" is no "he" (review)', async () => {
    const db = buildWorld();
    setCharacterProfile(db, 'doran', { pronouns: 'they/them', bio: 'Keeps the knife he gave them, long ago.' });
    await screenProfile(db, 'doran', [SAFE], NOW);
    expect([...givenPronouns(db, ['doran'])]).toEqual([]);
  });

  it('reads he/she from a bio the narrator is given too, as the narrator follows it ("She is a tall…")', async () => {
    const db = buildWorld();
    setCharacterProfile(db, 'doran', { bio: 'He keeps a battered ship in Landing Port 36 and any spare credit goes into it.' });
    expect([...givenPronouns(db, ['doran'])]).toEqual([]); // unchecked: the narrator isn't given the bio yet
    await screenProfile(db, 'doran', [SAFE], NOW);
    expect([...givenPronouns(db, ['doran'])]).toEqual(['he']); // "any" in a bio is just a word
  });
});

describe('narratorFirstPerson / withoutFirstPersonSentences — the narrator never speaks as itself (2026-12-17)', () => {
  const live = 'Derpy\'s gruff voice cuts through the hum as Derpy throws both arms wide. "Hell yes, this is great!" Derpy yells, grinning. I note this unexpected joy with quiet curiosity—another organic moment to record.';

  it('finds I, me, my, we, us and our in the narrator\'s own words', () => {
    expect(narratorFirstPerson(live)).toBe('I');
    for (const [t, w] of [['Vael arrives; we watch.', 'we'], ['The crowd parts for us.', 'us'], ['Vael meets my gaze.', 'my'], ["I'm told Vael arrives.", 'I'], ['Our station hums.', 'Our'], ['Vael ignores me.', 'me']] as const) {
      expect(narratorFirstPerson(t), t).toBe(w);
    }
  });

  it('allows them inside a character\'s quoted words, in names, and in ordinary words that only look alike', () => {
    expect(narratorFirstPerson('"I want my money back," Vael snaps, and "we" means everyone.')).toBeNull();
    expect(narratorFirstPerson('“Leave us,” Kestrel says.')).toBeNull();
    expect(narratorFirstPerson('Vael reaches Our Lady Dock.', ['Our Lady Dock'])).toBeNull();
    expect(narratorFirstPerson('Kestrel works the old mine; the US-7 drone hums; Unit-I idles.')).toBeNull();
    expect(narratorFirstPerson('Vael arrives, damp from the rain.')).toBeNull();
  });

  it('drops only the sentences where the narrator speaks as itself', () => {
    expect(withoutFirstPersonSentences(live).kept).toBe('Derpy\'s gruff voice cuts through the hum as Derpy throws both arms wide. "Hell yes, this is great!" Derpy yells, grinning.');
    expect(withoutFirstPersonSentences('I watch. We wait.')).toEqual({ kept: '', dropped: ['I watch.', 'We wait.'] });
    // A sentence ends after a closing quote; a title's or initial's full stop ends none (review).
    expect(withoutFirstPersonSentences('Vael says, "We go." I watch the hatch close.')).toEqual({ kept: 'Vael says, "We go."', dropped: ['I watch the hatch close.'] });
    expect(withoutFirstPersonSentences('I watch Dr. Orin wave as Kestrel leaves. The bay hums.')).toEqual({ kept: 'The bay hums.', dropped: ['I watch Dr. Orin wave as Kestrel leaves.'] });
    expect(withoutFirstPersonSentences('I check the I.D. card Kestrel shows. The bay hums.').kept).toBe('The bay hums.');
    expect(withoutFirstPersonSentences('Vael waits. "I will go," Vael says.').kept).toBe('Vael waits. "I will go," Vael says.');
  });
});
