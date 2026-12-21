import { describe, expect, it } from 'vitest';
import { escapeNamesIn, plainName } from './plainName.js';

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
