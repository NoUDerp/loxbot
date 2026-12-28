import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import type { MovementDeps, PostExtras } from '../types.js';
import { applyEncounterDeath } from './encounters.js';

function db() {
  const d = new Database(':memory:');
  applySchema(d);
  createPlayer(d, { userId: 'u1', characterName: 'Mar*row', species: 'human', locationId: 'mine', now: 0 });
  return d;
}

describe('applyEncounterDeath', () => {
  it('moves the view to the respawn point, posts the death as a card with its icon line where it happened (pinging them), and refreshes both rosters', async () => {
    const calls: string[] = [];
    const deps = {
      db: db(), now: () => 0,
      grantView: async (u: string, c: string) => { calls.push(`grant ${u} ${c}`); },
      revokeView: async (u: string, c: string) => { calls.push(`revoke ${u} ${c}`); },
      announce: async (c: string, m: string) => { calls.push(`announce ${c} ${m}`); },
      card: async (c: string, m: string, x: PostExtras) => { calls.push(`card ${c} ${m} [${x.summary}] ping ${String(x.ping)}`); },
      schedule: () => {}, cancel: () => {},
      refreshPresence: async (c: string) => { calls.push(`refresh ${c}`); },
    } satisfies MovementDeps;
    await applyEncounterDeath(deps, 'u1', { fromLocationId: 'mine', respawnLocationId: 'clinic' }, 'Rock Mite');
    expect(calls).toEqual([
      'revoke u1 mine',
      'grant u1 clinic',
      'card mine *Mar\\*row is slain by Rock Mite. Their corpse remains.* [💀 Mar\\*row is slain by a Rock Mite · their remains stay here] ping u1',
      'refresh mine',
      'refresh clinic',
    ]);
  });
});
