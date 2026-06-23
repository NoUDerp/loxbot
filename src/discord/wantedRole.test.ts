// src/discord/wantedRole.test.ts
import { describe, it, expect } from 'vitest';
import { wantedRoleActions } from './wantedRole.js';

describe('wantedRoleActions', () => {
  it('adds wanted members lacking the role and removes role-holders no longer wanted', () => {
    const wanted = new Set(['a', 'b', 'c']);
    const hasRole = new Set(['b', 'd']);
    const { toAdd, toRemove } = wantedRoleActions(wanted, hasRole);
    expect(toAdd.sort()).toEqual(['a', 'c']);
    expect(toRemove).toEqual(['d']);
  });

  it('is a no-op when DB and roles already agree', () => {
    const s = new Set(['x']);
    expect(wantedRoleActions(s, new Set(['x']))).toEqual({ toAdd: [], toRemove: [] });
  });
});
