import { getLocation } from '../db/repositories/locations.js';
import { getBiomeResource, listBiomeResources } from '../db/repositories/biomeResources.js';
import { getNode, upsertNode } from '../db/repositories/resourceNodes.js';
import { listSessions, listSessionsAtNode, setSessionAccrued, getSession, insertSession, deleteSession } from '../db/repositories/miningSessions.js';
import { getPlayer } from '../db/repositories/players.js';
import { conditionFor } from './weatherEffects.js';
import { giveItem, roomFor } from './inventory.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { moodFactorFor } from './mood.js';
import { grantDrip } from './drip.js';
import type { BiomeResourceRow, Db, MiningDeps } from '../types.js';

const MS_PER_MIN = 60000;

export function biomeResourceFor(db: Db, locationId: string, itemId: string): BiomeResourceRow | undefined {
  const loc = getLocation(db, locationId);
  if (!loc || !loc.biome) return undefined;
  return getBiomeResource(db, loc.biome, itemId);
}

export function settleNode(db: Db, locationId: string, itemId: string, now: number): void {
  const node = getNode(db, locationId, itemId);
  if (!node) return;
  const res = biomeResourceFor(db, locationId, itemId);
  if (!res) return;
  const dtMin = (now - node.last_update_at) / MS_PER_MIN;
  if (dtMin <= 0) return;

  const sessions = listSessionsAtNode(db, locationId, itemId);
  let amount = node.amount;
  if (sessions.length === 0) {
    amount = Math.min(res.max_amount, amount + res.regen_rate * dtMin);
  } else {
    const extracted = Math.min(amount, res.extraction_rate * dtMin);
    amount -= extracted;
    const share = extracted / sessions.length;
    for (const s of sessions) setSessionAccrued(db, s.player_id, s.accrued + share);
  }
  upsertNode(db, locationId, itemId, amount, now);
}

export function availableResources(db: Db, locationId: string, method: string): BiomeResourceRow[] {
  const loc = getLocation(db, locationId);
  if (!loc || !loc.biome) return [];
  return listBiomeResources(db, loc.biome).filter((r) => r.method === method);
}

export function startSession(
  db: Db,
  userId: string,
  method: string,
  itemId: string,
  now: number,
): { ok: boolean; reason?: string; endsAt?: number } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return { ok: false, reason: 'Register a character first.' };
  if (!player.current_location_id) return { ok: false, reason: "You can't harvest while travelling." };
  if (getSession(db, userId)) return { ok: false, reason: 'You are already harvesting — finish first.' };

  const loc = player.current_location_id;
  const res = biomeResourceFor(db, loc, itemId);
  if (!res || res.method !== method) return { ok: false, reason: `There's nothing to ${method} here.` };

  const endsAt = now + res.session_seconds * 1000;
  db.transaction(() => {
    if (!getNode(db, loc, itemId)) upsertNode(db, loc, itemId, res.max_amount, now);
    settleNode(db, loc, itemId, now); // settle existing miners before this one joins
    insertSession(db, { player_id: userId, location_id: loc, item_id: itemId, method, started_at: now, ends_at: endsAt, accrued: 0 });
  })();
  return { ok: true, endsAt };
}

export interface HarvestResult {
  playerId: string;
  itemId: string;
  method: string;
  locationId: string;
  /** How many went into the pack. */
  deposited: number;
  /** How many were gathered but went over the item's stack limit, so weren't kept. */
  left: number;
}

/** A harvest ended by leaving, for the reply; a count is absent when it's none. */
export interface Haul {
  harvested?: number;
  leftBehind?: number;
}
export const haulOf = (h: HarvestResult | null): Haul => ({
  ...(h && h.deposited > 0 ? { harvested: h.deposited } : {}),
  ...(h && h.left > 0 ? { leftBehind: h.left } : {}),
});
/** What `/move`, `/charter` and `/do` add to their reply when leaving ended a harvest ('' if it came to nothing). */
export function haulNote({ harvested = 0, leftBehind = 0 }: Haul): string {
  if (harvested === 0) return leftBehind > 0 ? ` You stop harvesting, but can't carry any of the ${leftBehind} you gathered.` : '';
  return ` You stop harvesting and pocket ${harvested}${leftBehind > 0 ? `; you can't carry the other ${leftBehind}` : ''}.`;
}

function settleAndDeposit(db: Db, userId: string, now: number): HarvestResult | null {
  const s = getSession(db, userId);
  if (!s) return null;
  const holder = { type: 'player', id: userId } as const;
  let deposited = 0;
  let left = 0;
  db.transaction(() => {
    settleNode(db, s.location_id, s.item_id, now);
    const settled = getSession(db, userId);
    const accrued = settled ? settled.accrued : 0;
    const mod = conditionFor(db, s.location_id)?.loot_modifier ?? 1.0;
    // Nothing is claimed of an item a GM has deleted since.
    const gathered = getItemDef(db, s.item_id) ? Math.floor(accrued * mod * moodFactorFor(db, userId)) : 0;
    // `giveItem` takes all or nothing, so only what fits is given: a haul over the stack limit was lost whole, and
    // said to be pocketed (2026-12-21).
    deposited = Math.min(gathered, roomFor(db, holder, s.item_id));
    left = gathered - deposited;
    if (deposited > 0) giveItem(db, holder, s.item_id, deposited, now);
    deleteSession(db, userId);
  })();
  return { playerId: userId, itemId: s.item_id, method: s.method, locationId: s.location_id, deposited, left };
}

export function completeSession(db: Db, userId: string, now: number): HarvestResult | null {
  const result = settleAndDeposit(db, userId, now);
  if (result && result.deposited > 0) grantDrip(db, userId, now);
  return result;
}

export function cancelSession(db: Db, userId: string, now: number): HarvestResult | null {
  return settleAndDeposit(db, userId, now);
}

export async function tickMining(deps: MiningDeps): Promise<void> {
  const now = deps.now();
  for (const s of listSessions(deps.db)) {
    if (now < s.ends_at) continue;
    try {
      const r = completeSession(deps.db, s.player_id, now);
      if (r && r.deposited + r.left > 0) {
        const name = getItemDef(deps.db, r.itemId)?.name ?? r.itemId;
        const verb = r.method === 'mine' ? 'mining' : 'gathering';
        const got = r.deposited > 0
          ? ` and collects ${r.deposited} ${name}${r.left > 0 ? `, but can't carry the other ${r.left}` : ''}`
          : `, but can't carry any more ${name}: ${r.left} left behind`;
        await deps.announce(r.locationId, `<@${r.playerId}> finishes ${verb}${got}.`);
      }
    } catch (error) {
      console.error(`mining tick failed for ${s.player_id}:`, error);
    }
  }
}

export async function reconcileMining(deps: MiningDeps): Promise<void> {
  await tickMining(deps);
}
