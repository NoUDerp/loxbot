import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, getBalance } from '../db/repositories/players.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { createTransit } from '../db/repositories/transits.js';
import { setDripAmount, setDripCapPerWindow } from '../db/repositories/config.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { insertSession } from '../db/repositories/miningSessions.js';
import type { MiningSessionRow } from '../types.js';
import { setBiomeEncounter } from '../db/repositories/biomeEncounters.js';
import { setEncounterLoot } from '../db/repositories/encounterLoot.js';
import { upsertSpawn } from '../db/repositories/encounterSpawns.js';
import type { MovementDeps } from '../types.js';
import { beginTransit, completeTransit } from './movement.js';
import { giveItem } from './inventory.js';
import { completeSession, cancelSession } from './mining.js';
import { resolveEncounter } from './encounters.js';

const N = 10; // fixed drip amount for these tests

function seq(values: number[]): () => number {
  let i = 0;
  return () => values[i++] ?? 1;
}

describe('drip hooks', () => {
  describe('arrival', () => {
    function makeDeps(now = 1000): MovementDeps & { calls: string[] } {
      const db = new Database(':memory:');
      applySchema(db);
      setDripAmount(db, N);
      setDripCapPerWindow(db, 1000);
      upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
      upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
      upsertEdge(db, '1', '2', { methods: 'walk', walkSeconds: 0 });
      createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 's', locationId: '1', now: 1 });
      const calls: string[] = [];
      return {
        db,
        calls,
        now: () => now,
        grantView: vi.fn(async (u, c) => void calls.push(`grant:${u}:${c}`)),
        revokeView: vi.fn(async (u, c) => void calls.push(`revoke:${u}:${c}`)),
        announce: vi.fn(async (c) => void calls.push(`announce:${c}`)),
        schedule: vi.fn(),
        cancel: vi.fn(),
      };
    }

    it('grants the drip on first arrival at a not-yet-discovered location, and not again on a repeat arrival', async () => {
      const deps = makeDeps(1000);
      const before = getBalance(deps.db, 'u1');
      const res = await beginTransit(deps, 'u1', '2');
      expect(res).toMatchObject({ ok: true, instant: true });
      expect(getBalance(deps.db, 'u1')).toBe(before + N);

      // move back to '1' (already discovered from the neighbor-discovery on first move) then back to '2' again.
      await beginTransit(deps, 'u1', '1');
      const afterReturn = getBalance(deps.db, 'u1');
      await beginTransit(deps, 'u1', '2');
      expect(getBalance(deps.db, 'u1')).toBe(afterReturn);
    });

    it('grants nothing extra when completeTransit lands on an already-discovered location', async () => {
      const deps = makeDeps(1000);
      // Discover '2' first via an instant hop.
      await beginTransit(deps, 'u1', '2');
      const balanceAfterFirstArrival = getBalance(deps.db, 'u1');
      // Simulate a second, timed trip landing back on the already-discovered '2'.
      createTransit(deps.db, { user_id: 'u1', from_id: '1', to_id: '2', method: 'walk', depart_at: 1000, arrive_at: 2000 });
      await completeTransit(deps, 'u1');
      expect(getBalance(deps.db, 'u1')).toBe(balanceAfterFirstArrival);
    });
  });

  describe('mining', () => {
    const MIN = 60000;
    function world() {
      const db = new Database(':memory:');
      applySchema(db);
      setDripAmount(db, N);
      setDripCapPerWindow(db, 1000);
      upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
      setLocationBiome(db, 'loc1', 'forest');
      defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
      setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
      createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
      return db;
    }
    function sess(): MiningSessionRow {
      return { player_id: 'u1', location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
    }

    it('grants the drip on a completed session that deposits > 0', () => {
      const db = world();
      upsertNode(db, 'loc1', 'wood', 100, 0);
      insertSession(db, sess());
      const before = getBalance(db, 'u1');
      const r = completeSession(db, 'u1', 1 * MIN); // extract 10, alone
      expect(r?.deposited).toBe(10);
      expect(getBalance(db, 'u1')).toBe(before + N);
    });

    it('grants it too when none of the haul fits: the session was still finished (2026-12-21)', () => {
      const db = world();
      giveItem(db, { type: 'player', id: 'u1' }, 'wood', 8, 0);
      defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 8 });
      upsertNode(db, 'loc1', 'wood', 100, 0);
      insertSession(db, sess());
      const before = getBalance(db, 'u1');
      expect(completeSession(db, 'u1', MIN)).toMatchObject({ deposited: 0, lost: 10 });
      expect(getBalance(db, 'u1')).toBe(before + N);
    });

    it('does NOT grant a drip on cancelSession', () => {
      const db = world();
      upsertNode(db, 'loc1', 'wood', 100, 0);
      insertSession(db, sess());
      const before = getBalance(db, 'u1');
      const r = cancelSession(db, 'u1', 30000); // partial accrual
      expect(r?.deposited).toBeGreaterThan(0);
      expect(getBalance(db, 'u1')).toBe(before);
    });
  });

  describe('hunting', () => {
    function world() {
      const db = new Database(':memory:');
      applySchema(db);
      setDripAmount(db, N);
      setDripCapPerWindow(db, 1000);
      upsertLocation(db, { id: 'loc1', planet: 'P', place: 'waste', name: 'Waste', now: 0 });
      setLocationBiome(db, 'loc1', 'waste');
      setBiomeEncounter(db, { id: 'wolf', biome: 'waste', name: 'Wolf', kind: 'monster', success_chance: 0.6, death_chance: 0.5, max_spawns: 5, regen_rate: 0 });
      setEncounterLoot(db, 'wolf', 'pelt', 0, 1);
      createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'loc1', now: 0 });
      upsertSpawn(db, 'loc1', 'wolf', 3, 0);
      return db;
    }

    it('grants the drip on a won encounter', () => {
      const db = world();
      const before = getBalance(db, 'u1');
      // success(0.1 < 0.6) -> win; loot roll(0.9 >= 0 drop_chance) -> no drop
      const out = resolveEncounter(db, 'u1', 'monster', 'wolf', 1000, seq([0.1, 0.9]));
      expect(out.outcome).toBe('won');
      expect(getBalance(db, 'u1')).toBe(before + N);
    });
  });
});
