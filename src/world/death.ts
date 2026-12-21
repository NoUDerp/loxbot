import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { getRespawnLocationId, getSpawnLocationId } from '../db/repositories/config.js';
import { createCorpse, getCorpse, deleteCorpse } from '../db/repositories/corpses.js';
import { ifCarried, refuseTooHeavy } from './carry.js';
import { holderContents, moveInstanceBetween, moveStack, takeStack, type Taken } from './inventory.js';
import { cancelSession } from './mining.js';
import type { Db, Holder, TradeItem } from '../types.js';

export function killPlayer(
  db: Db,
  userId: string,
  now: number,
): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'No living character to kill here.' };
  }
  const respawn = getRespawnLocationId(db) ?? getSpawnLocationId(db);
  if (!respawn) return { ok: false, reason: 'No respawn point is configured.' };

  const from = player.current_location_id;
  let corpseId = 0;
  db.transaction(() => {
    // Before the pack is emptied: a harvest ends with its harvester, and the haul stays with the rest of what they
    // carried. It ran on after they respawned elsewhere, and paid out there (2026-12-21).
    cancelSession(db, userId, now);
    corpseId = createCorpse(db, { location_id: from, owner_id: userId, died_at: now });
    const corpse: Holder = { type: 'corpse', id: String(corpseId) };
    const playerHolder: Holder = { type: 'player', id: userId };
    const contents = holderContents(db, playerHolder);
    for (const s of contents.stacks) moveStack(db, playerHolder, corpse, s.itemId, s.quantity);
    for (const i of contents.instances) moveInstanceBetween(db, i.instanceId, playerHolder, corpse, 'died', now);
    setPlayerLocation(db, userId, respawn);
  })();
  return { ok: true, corpseId, fromLocationId: from, respawnLocationId: respawn };
}

export function corpseContents(db: Db, corpseId: number) {
  return holderContents(db, { type: 'corpse', id: String(corpseId) });
}

export function lootItem(db: Db, userId: string, corpseId: number, ref: TradeItem, now: number): Taken {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'You must be at a location to loot.' };
  }
  const corpse = getCorpse(db, corpseId);
  if (!corpse || corpse.location_id !== player.current_location_id) {
    return { ok: false, reason: 'There is no such corpse here.' };
  }
  const corpseHolder: Holder = { type: 'corpse', id: String(corpseId) };
  const playerHolder: Holder = { type: 'player', id: userId };
  const result: Taken = ref.kind === 'stack'
    ? takeStack(db, corpseHolder, userId, ref.itemId, ref.qty)
    : ifCarried(db, [userId], () => moveInstanceBetween(db, ref.instanceId, corpseHolder, playerHolder, 'looted', now), refuseTooHeavy);
  if (!result.ok) return result;
  const left = holderContents(db, corpseHolder);
  if (left.stacks.length === 0 && left.instances.length === 0) deleteCorpse(db, corpseId);
  return result;
}
