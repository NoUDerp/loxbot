import { describe, expect, it } from 'vitest';
import { formatRoster } from './presence.js';

describe('formatRoster', () => {
  it('lists present characters alphabetically', () => {
    expect(formatRoster(['Vael', 'Lox', 'Ada'])).toBe('**Here:** Ada, Lox, Vael');
  });
  it('shows an empty notice when no one is present', () => {
    expect(formatRoster([])).toBe('*No one is here.*');
  });
});
