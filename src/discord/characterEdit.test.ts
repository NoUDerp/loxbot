import { describe, expect, it } from 'vitest';
import { characterEditModal, editedFields, orientationModal } from './characterEdit.js';
import { PRONOUNS_MAX } from '../world/character.js';

type Input = { custom_id: string; label: string; value?: string; required?: boolean; max_length?: number; placeholder?: string };
const inputs = (current: Parameters<typeof characterEditModal>[0]) =>
  (characterEditModal(current).toJSON().components as { components: Input[] }[]).map((row) => row.components[0]);

describe('the Edit Character form (2026-12-16: pronouns, typed freely)', () => {
  it('asks for name, pronouns, bio and portrait, prefilled; pronouns optional and open-ended', () => {
    const got = inputs({ name: 'Kestrel', pronouns: 'xe/xem', bio: 'Tall.', portraitUrl: null });
    expect(got.map((i) => i.custom_id)).toEqual(['name', 'pronouns', 'bio', 'portrait']);
    const pronouns = got[1];
    expect(pronouns).toMatchObject({ value: 'xe/xem', required: false, max_length: PRONOUNS_MAX });
    expect(pronouns.label.length).toBeLessThanOrEqual(45);
    expect(pronouns.label).toMatch(/empty/i);
    expect(pronouns.placeholder).toMatch(/they\/them/);
    expect(got[0].value).toBe('Kestrel');
  });

  it("never caps the box below the pronouns a player has (a long GM option), or the form wouldn't open (review)", () => {
    const long = 'a very long option a GM wrote out in full';
    expect(inputs({ name: 'Kestrel', pronouns: long, bio: null, portraitUrl: null })[1]).toMatchObject({ value: long, max_length: long.length });
  });

  it("orientation's form asks the same, pronouns prefilled with the menu's pick (2026-12-16)", () => {
    const json = (p?: string) => orientationModal(p).toJSON() as { custom_id: string; title: string; components: { components: Input[] }[] };
    const picked = json('they/them');
    expect(picked).toMatchObject({ custom_id: 'orientation:modal', title: 'Character details' });
    const got = picked.components.map((r) => r.components[0]);
    expect(got.map((i) => i.custom_id)).toEqual(['name', 'pronouns', 'bio', 'portrait']);
    expect(got[0].value).toBeUndefined();
    expect(got[1]).toMatchObject({ value: 'they/them', required: false });
    expect(json().components[1].components[0].value).toBeUndefined();
  });

  it('leaves the pronouns box empty when none are set', () => {
    expect(inputs({ name: 'Kestrel', pronouns: null, bio: null, portraitUrl: null })[1].value).toBeUndefined();
  });

  it('reads the form: an empty box is unspecified (null), never "unchanged"', () => {
    const form = (v: Record<string, string>) => (id: string) => v[id] ?? '';
    expect(editedFields(form({ name: 'Kestrel', pronouns: ' xe/xem ', bio: '', portrait: '' })))
      .toEqual({ name: 'Kestrel', pronouns: 'xe/xem', bio: null, portraitUrl: null });
    expect(editedFields(form({ name: 'Kestrel', pronouns: '  ', bio: 'Tall.', portrait: 'https://x.io/a.png' })))
      .toEqual({ name: 'Kestrel', pronouns: null, bio: 'Tall.', portraitUrl: 'https://x.io/a.png' });
  });
});
