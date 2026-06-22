import { describe, expect, it } from 'vitest';
import { makeRouteId } from './gm.js';

describe('makeRouteId', () => {
  it('joins hub and destination ids deterministically', () => {
    expect(makeRouteId('hub1', 'dest1')).toBe('hub1:dest1');
  });
});
