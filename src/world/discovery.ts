import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import type { Db } from '../types.js';
import { getNeighbors } from './graph.js';

/** Mark a location and its topological neighbors discovered for a player (permanent, idempotent). */
export function recordDiscovery(db: Db, userId: string, locationId: string, now: number): void {
  addDiscovery(db, userId, locationId, now);
  for (const nbr of getNeighbors(db, locationId)) {
    addDiscovery(db, userId, nbr.id, now);
  }
}
