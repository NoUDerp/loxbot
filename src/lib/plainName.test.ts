import { describe, expect, it } from 'vitest';
import { emojiShown, escapeNamesIn, plainName, plainLine, namesShown, cutEscaped } from './plainName.js';

describe('plainName', () => {
  it('escapes markdown and "[" so a name never shows as formatting or a link', () => {
    expect(plainName('*Kes_')).toBe('\\*Kes\\_');
    expect(plainName('[K](x)')).toBe('\\[K](x)');
    expect(plainName('Vael')).toBe('Vael');
  });
});

describe('escapeNamesIn (2026-12-21)', () => {
  it('escapes each name with markdown where it appears, and nothing else', () => {
    expect(escapeNamesIn('*Kes_ nods to Vael, and *Kes_ sits.', ['*Kes_', 'Vael'])).toBe('\\*Kes\\_ nods to Vael, and \\*Kes\\_ sits.');
    expect(escapeNamesIn('Vael **walks** in.', ['Vael'])).toBe('Vael **walks** in.');
  });

  it('takes the longest name first, and leaves an already escaped one alone', () => {
    expect(escapeNamesIn('*Kes_ and *Kes meet.', ['*Kes', '*Kes_'])).toBe('\\*Kes\\_ and \\*Kes meet.');
    expect(escapeNamesIn('\\*Kes\\_ arrives.', ['*Kes_'])).toBe('\\*Kes\\_ arrives.');
    expect(escapeNamesIn('\\*Kes arrives.', ['*Kes'])).toBe('\\*Kes arrives.');
  });

  it('reads a name with regex characters literally', () => {
    expect(escapeNamesIn('K.*+ waves at Kxx.', ['K.*+'])).toBe('K.\\*+ waves at Kxx.');
  });
});

describe('runs of formatting characters (review, 2026-12-21)', () => {
  it('escapes every one, so none is left to close the bold or italics around the name', () => {
    for (const c of ['*', '_', '~', '`', '|', '\\', '[']) {
      for (let k = 1; k <= 9; k++) expect(plainName(c.repeat(k))).toBe(`\\${c}`.repeat(k));
    }
  });
});

describe('emojiShown (review, 2026-12-30)', () => {
  it('leaves each custom Discord emoji whole, and escapes everything else around them', () => {
    expect(emojiShown('<:acid_rain:123>')).toBe('<:acid_rain:123>');
    expect(emojiShown('<a:spin_1:9>')).toBe('<a:spin_1:9>');
    expect(emojiShown('<:a_b:1><:c_d:2>')).toBe('<:a_b:1><:c_d:2>');
    expect(emojiShown('<:a_b:1>*')).toBe('<:a_b:1>\\*');
    expect(emojiShown(':acid_rain:')).toBe(':acid\\_rain:'); // not a custom emoji: escaped as typed
    expect(emojiShown('🌧️')).toBe('🌧️');
  });
});

describe('escapeNamesIn takes raw text, as the narrator wrote it (fifth review, 2026-12-30)', () => {
  it('shows a name with a backslash in it as typed', () => {
    expect(escapeNamesIn('\\_K waves.', ['\\_K'])).toBe('\\\\\\_K waves.');
    expect(escapeNamesIn('Va\\ waves.', ['a\\'])).toBe('Va\\\\ waves.');
  });

  it("leaves a name the narrator escaped itself, so it isn't escaped twice", () => {
    expect(escapeNamesIn('\\*Star waves.', ['*Star'])).toBe('\\*Star waves.');
  });
});

describe('plainLine: a line the game writes, every name in it shown as typed (fifth review, 2026-12-30)', () => {
  it('escapes what goes in, and nothing of the line around it', () => {
    expect(plainLine`*${'Kes_trel'} drops ${'2× Star*Dust'}.*`).toBe('*Kes\\_trel drops 2× Star\\*Dust.*');
    expect(plainLine`*${'Kes'} bets ${20} credits.*`).toBe('*Kes bets 20 credits.*');
    expect(plainLine`${'\\'}`).toBe('\\\\');
  });
});

describe("a name the narrator escaped itself, beside a name ending in a backslash (sixth review, 2026-12-31)", () => {
  it('is kept as the narrator wrote it', () => {
    expect(namesShown('Ka\\_e waves.', ['Ka_e', 'a\\'])).toBe('Ka\\_e waves.');
    expect(namesShown('Ka\\_e waves.', ['Ka_e', '\\'])).toBe('Ka\\_e waves.');
    expect(namesShown('*Ka\\_e and Ka_e wave.*', ['Ka_e'])).toBe('*Ka\\_e and Ka\\_e wave.*');
  });
});

describe("a name the narrator escaped only at its start (seventh review, 2026-12-31)", () => {
  it('is shown as typed, its italics kept', () => {
    expect(namesShown('*\\*Kes_ waves.*', ['*Kes_'])).toBe('*\\*Kes\\_ waves.*');
    expect(namesShown('\\_Vex_ waves.', ['_Vex_'])).toBe('\\_Vex\\_ waves.');
  });
});

describe('cutEscaped: shown text cut to a size (seventh review, 2026-12-31)', () => {
  it('never ends in a lone backslash or half of an emoji', () => {
    expect(cutEscaped('Ka\\_e', 3)).toBe('Ka');
    expect(cutEscaped('Ka\\\\e', 4)).toBe('Ka\\\\');
    expect(cutEscaped('a😀', 2)).toBe('a');
    expect(cutEscaped('abc', 5)).toBe('abc');
  });
});
