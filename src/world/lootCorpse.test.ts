import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { createCorpse, getCorpse } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from './death.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'field', planet: 'P', place: 'field', name: 'Field', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'looter', characterName: 'L', species: 's', locationId: 'field', now: 0 });
  return db;
}

describe('lootItem', () => {
  it('moves a stack from the corpse to a co-located looter', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 4, 0);
    expect(lootItem(db, 'looter', id, { kind: 'stack', itemId: 'ore', qty: 2 }, 9).ok).toBe(true);
    expect(getStack(db, 'player', 'looter', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'corpse', String(id), 'ore')?.quantity).toBe(2);
  });
  it('loots a unique instance with looted history and deletes the emptied corpse', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    const swordId = createInstance(db, 'sword', 'corpse', String(id), '[]');
    expect(lootItem(db, 'looter', id, { kind: 'instance', instanceId: swordId }, 9).ok).toBe(true);
    expect(getInstance(db, swordId)).toMatchObject({ holder_type: 'player', holder_id: 'looter' });
    expect(JSON.parse(getInstance(db, swordId)!.history)).toEqual([{ event: 'looted', at: 9 }]);
    expect(getCorpse(db, id)).toBeUndefined(); // corpse emptied → removed
  });
  it('rejects when the looter is not at the corpse location', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 1, 0);
    setPlayerLocation(db, 'looter', 'elsewhere');
    expect(lootItem(db, 'looter', id, { kind: 'stack', itemId: 'ore', qty: 1 }, 9).ok).toBe(false);
  });
  it('corpseContents reflects the corpse holdings', () => {
    const db = world();
    const id = createCorpse(db, { location_id: 'field', owner_id: 'dead', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 3, 0);
    expect(corpseContents(db, id).stacks).toEqual([{ itemId: 'ore', quantity: 3, name: 'Ore', rarity: 'common' }]);
  });
});
