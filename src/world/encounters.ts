import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getBiomeEncounter, listBiomeEncounters } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import type { BiomeEncounterRow, Db } from '../types.js';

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
