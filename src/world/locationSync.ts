import { getSpawnLocationId, getWorldCategoryIds } from '../db/repositories/config.js';
import {
  getLocation,
  renameLocation,
  retireLocation,
  upsertLocation,
} from '../db/repositories/locations.js';
import {
  listActivePlayersAt,
  setPlayerLocation,
} from '../db/repositories/players.js';
import { deleteSession } from '../db/repositories/miningSessions.js';
import { slugify } from '../lib/ids.js';
import type { Db } from '../types.js';

function isWorldCategory(db: Db, parentId: string | null): boolean {
  return parentId != null && getWorldCategoryIds(db).includes(parentId);
}

/**
 * A text channel inside a marked category (a "planet") is a location: the
 * **planet** is the category's name and the **place** is the channel's name.
 * Any channel name works — no special format required.
 */
export function syncChannelCreated(
  db: Db,
  ch: { id: string; parentId: string | null; name: string; planetName?: string | null; now: number },
): { registered: boolean; planet?: string; reason?: string } {
  if (!isWorldCategory(db, ch.parentId)) return { registered: false };
  const planet = slugify(ch.planetName ?? '');
  if (!planet) {
    return { registered: false, reason: `The planet category for "${ch.name}" has no usable name.` };
  }
  upsertLocation(db, { id: ch.id, planet, place: slugify(ch.name), name: ch.name, now: ch.now });
  return { registered: true, planet };
}

/**
 * Re-plan an existing location after a channel rename (new place) or a planet
 * (category) rename (new planet). If no planetName is supplied, the location
 * keeps its current planet.
 */
export function syncChannelRenamed(
  db: Db,
  ch: { id: string; parentId: string | null; name: string; planetName?: string | null },
): { ok: boolean; reason?: string } {
  const existing = getLocation(db, ch.id);
  if (!existing) return { ok: false };
  const planet = ch.planetName ? slugify(ch.planetName) : existing.planet;
  renameLocation(db, ch.id, { planet, place: slugify(ch.name), name: ch.name });
  return { ok: true };
}

export function syncChannelDeleted(db: Db, id: string): { evacuated: string[] } {
  const existing = getLocation(db, id);
  if (!existing) return { evacuated: [] };
  const spawn = getSpawnLocationId(db);
  const players = listActivePlayersAt(db, id);
  db.transaction(() => {
    for (const player of players) {
      deleteSession(db, player.user_id);
      setPlayerLocation(db, player.user_id, spawn ?? null);
    }
    retireLocation(db, id);
  })();
  return { evacuated: players.map((p) => p.user_id) };
}
