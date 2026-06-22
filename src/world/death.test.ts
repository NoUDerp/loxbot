import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setRespawnLocationId } from '../db/repositories/config.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { killPlayer } from './death.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'field', planet: 'P', place: 'field', name: 'Field', now: 0 });
  upsertLocation(db, { id: 'medbay', planet: 'P', place: 'medbay', name: 'Medbay', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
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
