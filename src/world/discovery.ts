import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import type { Db } from '../types.js';
import { getNeighbors } from './graph.js';
import { gainFromExploring } from './skills.js';

/** Mark a location and its topological neighbors discovered for a player (permanent, idempotent). */
export function recordDiscovery(db: Db, userId: string, locationId: string, now: number): void {
  addDiscovery(db, userId, locationId, now);
  // Standing somewhere for the first time sharpens Perception a little (2026-12-17).
  gainFromExploring(db, userId, locationId, now);
  for (const nbr of getNeighbors(db, locationId)) {
    addDiscovery(db, userId, nbr.id, now);
  }
}
