import { describe, expect, it } from 'vitest';
import { canonicalPair, slugify } from './ids.js';

describe('canonicalPair', () => {
  it('orders endpoints deterministically regardless of argument order', () => {
    expect(canonicalPair('b', 'a')).toEqual(['a', 'b']);
    expect(canonicalPair('a', 'b')).toEqual(['a', 'b']);
  });
});

describe('slugify', () => {
  it('lowercases and hyphenates names', () => {
    expect(slugify('Kepler Prime')).toBe('kepler-prime');
    expect(slugify('The Surface')).toBe('the-surface');
    expect(slugify('prison')).toBe('prison');
  });
  it('leaves an already-slug channel name unchanged', () => {
    expect(slugify('the-surface')).toBe('the-surface');
    expect(slugify('space_elevator')).toBe('space-elevator');
  });
  it('collapses and trims runs of separators', () => {
    expect(slugify('  Outer __ Rim!! ')).toBe('outer-rim');
  });
});
