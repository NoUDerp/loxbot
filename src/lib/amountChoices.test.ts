import { describe, expect, it } from 'vitest';
import { amountChoices } from './amountChoices.js';

const labels = (have: number, fit?: number) => amountChoices(have, fit).map((c) => `${c.label} = ${c.value}`);

describe('amountChoices: how many, when there is more than one (2026-12-21)', () => {
  it.each([
    [40, undefined, ['One = 1', 'Half (20) = 20', 'All (40) = 40']],
    [5, undefined, ['One = 1', 'Half (2) = 2', 'All (5) = 5']],
    [3, undefined, ['One = 1', 'All (3) = 3']],
    [2, undefined, ['One = 1', 'All (2) = 2']],
    [40, 40, ['One = 1', 'Half (20) = 20', 'All (40) = 40']],
    [40, 37, ['One = 1', 'Half (20) = 20', 'As many as you can carry (37) = 37']],
    [40, 20, ['One = 1', 'As many as you can carry (20) = 20']],
    [40, 6, ['One = 1', 'As many as you can carry (6) = 6']],
  ])('of %i, with room for %s', (have, fit, expected) => {
    expect(labels(have, fit)).toEqual(expected);
  });
  it('a hold has room, not someone who carries', () => {
    expect(amountChoices(40, 37, 'fit').at(-1)).toEqual({ label: 'As many as fit (37)', value: 37 });
  });
  it.each([[1, undefined], [0, undefined], [40, 1], [40, 0]])('asks nothing of %i with room for %s: one is all it could be', (have, fit) => {
    expect(amountChoices(have, fit)).toEqual([]);
  });
});
