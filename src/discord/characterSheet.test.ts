import { describe, expect, it } from 'vitest';
import type { CharacterSheet } from '../types.js';
import { characterEmbed } from './characterSheet.js';

const sheet = (knownBest: CharacterSheet['knownBest']): CharacterSheet => ({
  name: 'Vael', species: 'corvid', pronouns: null, origin: null, demeanor: null, bio: null, portraitUrl: null,
  balance: 5, locationName: 'Dock', mood: { happiness: 50, energy: 50, comfort: 50, sociability: 50 }, knownBest,
});

describe('characterEmbed', () => {
  it('lists whom the character knows best, with how well (2026-12-17: per pair, no Perception)', () => {
    const embed = characterEmbed(sheet([{ name: 'Derpy', points: 37, tier: 'Familiar' }, { name: 'Loxen', points: 15, tier: 'Acquaintance' }])).toJSON();
    expect(embed.fields?.find((f) => f.name === 'Knows best')?.value).toBe('Derpy: 37 (Familiar)\nLoxen: 15 (Acquaintance)');
    expect(embed.fields?.some((f) => f.name === 'Perception')).toBe(false);
  });

  it('says how to come to know someone when the character knows no one yet', () => {
    const embed = characterEmbed(sheet([])).toJSON();
    // How knowing grows now (2026-12-21, review): talking, gifts and trades, looks; never "time together".
    expect(embed.fields?.find((f) => f.name === 'Knows best')?.value).toBe('*No one yet: talking, gifts and trades, and looking build it.*');
  });
});
