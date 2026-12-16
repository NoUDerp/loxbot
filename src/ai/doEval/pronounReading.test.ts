import { describe, expect, it } from 'vitest';
import { readPronouns } from './pronounReading.js';

describe('readPronouns (the pronoun check reads each narration by word; third review)', () => {
  it('counts a profile pasted into the prose apart, never as given', () => {
    expect(readPronouns('Kestrel feels fae/faer hunger and fae/faer bites.', 'fae').reading).toBe('pasted');
    expect(readPronouns('Kestrel sets off, xe / xem steady.', 'xe').reading).toBe('pasted');
  });

  it('counts they beside the given set apart: it may mean the character', () => {
    expect(readPronouns('Kestrel bites with their teeth. Xe eats.', 'xe').reading).toBe('given and they');
    expect(readPronouns('Xe eats, and xyr hands shake.', 'xe').reading).toBe('given');
  });

  it('reads the rest as before: they only, no pronoun, other; quotes left out', () => {
    expect(readPronouns('Vael arrives, their footsteps quiet.', 'xe').reading).toBe('they only');
    expect(readPronouns('Vael arrives.', 'fae').reading).toBe('no pronoun');
    expect(readPronouns("Doran's lungs fill as xe turns.", 'none').reading).toBe('other');
    expect(readPronouns('Kestrel says, "she is late," and waves.', 'none').reading).toBe('no pronoun');
    expect(readPronouns('They wave.', 'they').reading).toBe('given');
  });
});
