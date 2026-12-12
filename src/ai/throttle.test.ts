import { describe, expect, it } from 'vitest';
import { HOUR_MS, RollingQuota } from './throttle.js';

describe('RollingQuota', () => {
  it('allows up to the limit per key within the window', () => {
    const q = new RollingQuota(HOUR_MS);
    expect(q.tryTake('a', 2, 0)).toBe(true);
    expect(q.tryTake('a', 2, 1)).toBe(true);
    expect(q.tryTake('a', 2, 2)).toBe(false);
    expect(q.tryTake('b', 2, 2)).toBe(true); // keys are independent
  });

  it('frees a slot once the oldest use leaves the window', () => {
    const q = new RollingQuota(HOUR_MS);
    q.tryTake('a', 1, 0);
    expect(q.tryTake('a', 1, HOUR_MS - 1)).toBe(false);
    expect(q.tryTake('a', 1, HOUR_MS)).toBe(true);
  });

  it('canTake checks without counting', () => {
    const q = new RollingQuota(HOUR_MS);
    expect(q.canTake('a', 1, 0)).toBe(true);
    expect(q.canTake('a', 1, 0)).toBe(true);
    q.tryTake('a', 1, 0);
    expect(q.canTake('a', 1, 1)).toBe(false);
  });

  it('a limit of 0 allows nothing', () => {
    expect(new RollingQuota(HOUR_MS).tryTake('a', 0, 0)).toBe(false);
  });
});
