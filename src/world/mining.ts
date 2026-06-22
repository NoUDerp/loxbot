import { getLocation } from '../db/repositories/locations.js';
import { getBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode, upsertNode } from '../db/repositories/resourceNodes.js';
import { listSessionsAtNode, setSessionAccrued } from '../db/repositories/miningSessions.js';
import type { BiomeResourceRow, Db } from '../types.js';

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
