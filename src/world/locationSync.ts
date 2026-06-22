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
import { parseLocationName } from '../lib/ids.js';
import type { Db } from '../types.js';

function isWorldCategory(db: Db, parentId: string | null): boolean {
  return parentId != null && getWorldCategoryIds(db).includes(parentId);
}

export function syncChannelCreated(
  db: Db,
  ch: { id: string; parentId: string | null; name: string; now: number },
): { registered: boolean; reason?: string } {
  if (!isWorldCategory(db, ch.parentId)) return { registered: false };
  const parsed = parseLocationName(ch.name);
  if (!parsed) {
    return { registered: false, reason: `Channel name "${ch.name}" is not "planet-place".` };
  }
  upsertLocation(db, { id: ch.id, ...parsed, name: ch.name, now: ch.now });
  return { registered: true };
}

export function syncChannelRenamed(
  db: Db,
  ch: { id: string; parentId: string | null; name: string },
): { ok: boolean; reason?: string } {
  const existing = getLocation(db, ch.id);
  if (!existing) return { ok: false };
  const parsed = parseLocationName(ch.name);
  if (!parsed) {
    return { ok: false, reason: `Channel name "${ch.name}" is not "planet-place".` };
  }
  renameLocation(db, ch.id, { ...parsed, name: ch.name });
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
