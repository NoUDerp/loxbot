import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { getRespawnLocationId, getSpawnLocationId } from '../db/repositories/config.js';
import { createCorpse } from '../db/repositories/corpses.js';
import { holderContents, moveInstanceBetween, moveStack } from './inventory.js';
import type { Db, Holder } from '../types.js';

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
