import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getBiomeEncounter, listBiomeEncounters } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { conditionFor } from './weatherEffects.js';
import { listEncounterLoot } from '../db/repositories/encounterLoot.js';
import { giveItem } from './inventory.js';
import { killPlayer } from './death.js';
import { moodFactorFor } from './mood.js';
import { grantDrip } from './drip.js';
import type { BiomeEncounterRow, Db, EncounterOutcome, MovementDeps } from '../types.js';

const MS_PER_MIN = 60000;

export function settleSpawn(db: Db, locationId: string, encounterId: string, now: number): void {
  const enc = getBiomeEncounter(db, encounterId);
  if (!enc) return;
  const spawn = getSpawn(db, locationId, encounterId);
  if (!spawn) {
    upsertSpawn(db, locationId, encounterId, enc.max_spawns, now);
    return;
  }
  const dtMin = (now - spawn.last_update_at) / MS_PER_MIN;
  if (dtMin <= 0) return;
  const count = spawn.count < enc.max_spawns ? Math.min(enc.max_spawns, spawn.count + enc.regen_rate * dtMin) : spawn.count;
  upsertSpawn(db, locationId, encounterId, count, now);
}

export function availableEncounters(db: Db, userId: string, method: string, now: number): BiomeEncounterRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  const loc = player.current_location_id;
  const biome = getLocation(db, loc)?.biome;
  if (!biome) return [];
  return listBiomeEncounters(db, biome)
    .filter((e) => e.kind === method)
    .filter((e) => {
      settleSpawn(db, loc, e.id, now);
      return (getSpawn(db, loc, e.id)?.count ?? 0) >= 1;
    });
}

export function resolveEncounter(db: Db, userId: string, method: string, encounterId: string, now: number, rng: () => number): EncounterOutcome {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { outcome: 'rejected', reason: 'You are in no state to do that here.' };
  }
  const loc = player.current_location_id;
  const enc = getBiomeEncounter(db, encounterId);
  if (!enc || enc.biome !== getLocation(db, loc)?.biome || enc.kind !== method) {
    return { outcome: 'rejected', reason: 'There is nothing like that to face here.' };
  }
  settleSpawn(db, loc, encounterId, now);
  const spawn = getSpawn(db, loc, encounterId);
  if (!spawn || spawn.count < 1) return { outcome: 'rejected', reason: 'There are none left here right now.' };

  const combatMod = conditionFor(db, loc)?.combat_modifier ?? 1.0;
  const effSuccess = Math.min(1, (enc.success_chance / combatMod) * moodFactorFor(db, userId));
  if (rng() < effSuccess) {
    const drops: { itemId: string; qty: number }[] = [];
    db.transaction(() => {
      upsertSpawn(db, loc, encounterId, spawn.count - 1, now);
      for (const l of listEncounterLoot(db, encounterId)) {
        if (rng() < l.drop_chance) {
          const r = giveItem(db, { type: 'player', id: userId }, l.item_id, l.qty, now);
          if (r.ok) drops.push({ itemId: l.item_id, qty: l.qty });
        }
      }
    })();
    grantDrip(db, userId, now);
    return { outcome: 'won', drops };
  }
  if (rng() < enc.death_chance) {
    const death = killPlayer(db, userId, now);
    if (death.ok) {
      return { outcome: 'died', corpseId: death.corpseId!, fromLocationId: death.fromLocationId!, respawnLocationId: death.respawnLocationId! };
    }
  }
  return { outcome: 'escaped' };
}

/**
 * The world side of dying in an encounter (after `resolveEncounter` returned
 * `died`): the player now sees the respawn point instead, and the death is
 * announced where it happened. Shared by `/hunt`, `/pillage` and `/do`.
 */
export async function applyEncounterDeath(
  deps: MovementDeps,
  userId: string,
  death: { fromLocationId: string; respawnLocationId: string },
  creature: string,
): Promise<void> {
  await deps.revokeView(userId, death.fromLocationId);
  await deps.grantView(userId, death.respawnLocationId);
  await deps.announce(death.fromLocationId, `💀 <@${userId}> is slain by ${creature}. Their corpse remains.`);
  await deps.refreshPresence?.(death.fromLocationId);
  await deps.refreshPresence?.(death.respawnLocationId);
}
