import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { createPlayer, getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setRespawnLocationId, setCarryLimitKg } from '../db/repositories/config.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { killPlayer } from './death.js';
import { startSession } from './mining.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'field', planet: 'P', place: 'field', name: 'Field', now: 0 });
  upsertLocation(db, { id: 'medbay', planet: 'P', place: 'medbay', name: 'Medbay', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1 });
  setRespawnLocationId(db, 'medbay');
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: 'field', now: 0 });
  return db;
}

describe('killPlayer', () => {
  it('moves all items onto a corpse and respawns the player (not imprisoned)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 0);
    const swordId = createInstance(db, 'sword', 'player', 'u1', '[]');
    const r = killPlayer(db, 'u1', 700);
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ fromLocationId: 'field', respawnLocationId: 'medbay' });
    // player emptied + relocated, not imprisoned
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    expect(getPlayer(db, 'u1')).toMatchObject({ current_location_id: 'medbay', imprisoned: 0 });
    // corpse at the death location holds the items
    const corpses = listCorpsesAt(db, 'field');
    expect(corpses).toHaveLength(1);
    expect(corpses[0].id).toBe(r.corpseId);
    expect(getStack(db, 'corpse', String(r.corpseId), 'ore')?.quantity).toBe(5);
    expect(getInstance(db, swordId)).toMatchObject({ holder_type: 'corpse', holder_id: String(r.corpseId) });
    expect(JSON.parse(getInstance(db, swordId)!.history)).toEqual([{ event: 'died', at: 700 }]);
  });
  describe('while harvesting (2026-12-21)', () => {
    /** A minute's gathering, 10 ore, by someone already carrying 5. */
    function harvesting(max = 300) {
      const db = world();
      setCarryLimitKg(db, { base: max, perEnergy: 0 });
      setLocationBiome(db, 'field', 'plain');
      setBiomeResource(db, { biome: 'plain', item_id: 'ore', method: 'mine', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
      giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 0);
      expect(startSession(db, 'u1', 'mine', 'ore', 0).ok).toBe(true);
      return db;
    }
    it('the harvest ends, and its haul stays with the remains', () => {
      const db = harvesting();
      const r = killPlayer(db, 'u1', 60_000);
      expect(getSession(db, 'u1')).toBeUndefined();
      expect(getStack(db, 'corpse', String(r.corpseId), 'ore')?.quantity).toBe(15);
      expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    });
    it('only as much of it as they could have carried; the rest lies beside them', () => {
      const db = harvesting(12);
      const r = killPlayer(db, 'u1', 60_000);
      expect(getStack(db, 'corpse', String(r.corpseId), 'ore')?.quantity).toBe(12);
      expect(getStack(db, 'location', 'field', 'ore')?.quantity).toBe(3);
    });
    it('a death that is refused leaves it running', () => {
      const db = harvesting();
      db.prepare("DELETE FROM config WHERE key = 'respawn_location_id'").run();
      expect(killPlayer(db, 'u1', 60_000).ok).toBe(false);
      expect(getSession(db, 'u1')).toBeTruthy();
      expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(5);
    });
  });
  it('falls back to spawn_location_id when respawn is unset', () => {
    const db = world();
    db.prepare("DELETE FROM config WHERE key = 'respawn_location_id'").run();
    setSpawnLocationId(db, 'medbay');
    expect(killPlayer(db, 'u1', 1).respawnLocationId).toBe('medbay');
  });
  it('rejects (mutating nothing) when no respawn point is configured', () => {
    const db = world();
    db.prepare("DELETE FROM config WHERE key = 'respawn_location_id'").run();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 0);
    expect(killPlayer(db, 'u1', 1).ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3);
    expect(listCorpsesAt(db, 'field')).toHaveLength(0);
  });
  it('rejects a player with no current location (mid-transit)', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(killPlayer(db, 'u1', 1).ok).toBe(false);
  });
});
