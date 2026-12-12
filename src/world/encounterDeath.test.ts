import { describe, expect, it } from 'vitest';
import type { MovementDeps } from '../types.js';
import { applyEncounterDeath } from './encounters.js';

describe('applyEncounterDeath', () => {
  it('moves the view to the respawn point, announces the death where it happened, and refreshes both rosters', async () => {
    const calls: string[] = [];
    const deps = {
      db: {} as never, now: () => 0,
      grantView: async (u: string, c: string) => { calls.push(`grant ${u} ${c}`); },
      revokeView: async (u: string, c: string) => { calls.push(`revoke ${u} ${c}`); },
      announce: async (c: string, m: string) => { calls.push(`announce ${c} ${m}`); },
      schedule: () => {}, cancel: () => {},
      refreshPresence: async (c: string) => { calls.push(`refresh ${c}`); },
    } satisfies MovementDeps;
    await applyEncounterDeath(deps, 'u1', { fromLocationId: 'mine', respawnLocationId: 'clinic' }, 'Rock Mite');
    expect(calls).toEqual([
      'revoke u1 mine',
      'grant u1 clinic',
      'announce mine 💀 <@u1> is slain by Rock Mite. Their corpse remains.',
      'refresh mine',
      'refresh clinic',
    ]);
  });
});
