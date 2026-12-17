import { describe, expect, it } from 'vitest';
import { characterEmbed } from './characterSheet.js';

describe('characterEmbed', () => {
  it('shows Perception with its tier', () => {
    const embed = characterEmbed({
      name: 'Vael', species: 'corvid', pronouns: null, origin: null, demeanor: null, bio: null, portraitUrl: null,
      balance: 5, locationName: 'Dock', mood: { happiness: 50, energy: 50, comfort: 50, sociability: 50 }, perception: 37,
    }).toJSON();
    expect(embed.fields?.find((f) => f.name === 'Perception')?.value).toBe('37 (Keen)');
  });
});
