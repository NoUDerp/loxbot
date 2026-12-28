import { plainName } from '../lib/plainName.js';
import { summarize } from '../lib/changeSummary.js';
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getBiomeEncounter, listBiomeEncounters } from '../db/repositories/biomeEncounters.js';
import { getSpawn, upsertSpawn } from '../db/repositories/encounterSpawns.js';
import { conditionFor } from './weatherEffects.js';
import { listEncounterLoot } from '../db/repositories/encounterLoot.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { howManyFit } from './carry.js';
import { giveItem } from './inventory.js';
import { killPlayer } from './death.js';
import { moodFactorFor } from './mood.js';
import { grantDrip } from './drip.js';
import type { BiomeEncounterRow, Db, EncounterOutcome, Loot, MovementDeps } from '../types.js';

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

const named = (db: Db, loot: readonly Loot[]) => loot.map((l) => `${l.qty}× ${getItemDef(db, l.itemId)?.name ?? l.itemId}`).join(', ');
/** What a win says of its loot, to the player: what they took, what lies on the ground, or `nothing`. */
export function lootLine(db: Db, { drops, left }: { drops: readonly Loot[]; left: readonly Loot[] }, nothing: string): string {
  const said = [...(drops.length ? [`Loot: ${named(db, drops)}.`] : []), ...(left.length ? [`Too heavy to carry, so left on the ground: ${named(db, left)}.`] : [])];
  return said.length ? said.join(' ') : nothing;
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
    const drops: Loot[] = [];
    const left: Loot[] = [];
    db.transaction(() => {
      upsertSpawn(db, loc, encounterId, spawn.count - 1, now);
      for (const l of listEncounterLoot(db, encounterId)) {
        if (rng() < l.drop_chance) {
          if (!getItemDef(db, l.item_id)) continue; // deleted by a GM since: no loot
          const taken = howManyFit(db, userId, l.item_id, l.qty);
          if (taken > 0 && giveItem(db, { type: 'player', id: userId }, l.item_id, taken, now).ok) drops.push({ itemId: l.item_id, qty: taken });
          const rest = l.qty - taken;
          if (rest > 0 && giveItem(db, { type: 'location', id: loc }, l.item_id, rest, now).ok) left.push({ itemId: l.item_id, qty: rest });
        }
      }
    })();
    grantDrip(db, userId, now);
    return { outcome: 'won', drops, left };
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
  /** A hunt's creature, or a pillaged ruin (review, 2026-12-28: "slain by an Abandoned Outpost"). */
  by: 'creature' | 'ruin' = 'creature',
): Promise<void> {
  // A card with its icon line, pinging them (2026-12-28; it was a signed line @mentioning them) — posted before their
  // view of the place goes, so the ping reaches them (review).
  const who = getPlayer(deps.db, userId)?.character_name ?? 'Someone';
  const place = /^the\s/i.test(creature) ? plainName(creature) : `the ${plainName(creature)}`;
  const text = by === 'ruin'
    ? `*${plainName(who)} is slain at ${place}. Their corpse remains.*`
    : `*${plainName(who)} is slain by ${plainName(creature)}. Their corpse remains.*`;
  const summary = by === 'ruin' ? summarize.slainAt(who, creature) : summarize.slain(who, creature);
  if (deps.card) await deps.card(death.fromLocationId, text, { summary, ping: userId });
  else await deps.announce(death.fromLocationId, text);
  await deps.revokeView(userId, death.fromLocationId);
  await deps.grantView(userId, death.respawnLocationId);
  await deps.refreshPresence?.(death.fromLocationId);
  await deps.refreshPresence?.(death.respawnLocationId);
}
