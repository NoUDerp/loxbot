import { describe, expect, it } from 'vitest';
import { canonicalPair, parseLocationName } from './ids.js';

describe('canonicalPair', () => {
  it('orders endpoints deterministically regardless of argument order', () => {
    expect(canonicalPair('b', 'a')).toEqual(['a', 'b']);
    expect(canonicalPair('a', 'b')).toEqual(['a', 'b']);
  });
});

describe('parseLocationName', () => {
  it('parses planet-place', () => {
    expect(parseLocationName('abrogate-tavern')).toEqual({
      planet: 'abrogate',
      place: 'tavern',
    });
  });
  it('keeps underscores in the place segment', () => {
    expect(parseLocationName('abrogate-space_elevator')).toEqual({
      planet: 'abrogate',
      place: 'space_elevator',
    });
  });
  it('rejects malformed names', () => {
    expect(parseLocationName('lobby')).toBeNull();
    expect(parseLocationName('Abrogate-Tavern')).toBeNull();
  });
});
