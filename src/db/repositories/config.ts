import type { Db } from '../../types.js';

export type TravelMethod = 'walk' | 'bike' | 'vehicle';
export type TravelDurations = Record<TravelMethod, number>;

const DEFAULT_DURATIONS: TravelDurations = { walk: 60, bike: 30, vehicle: 10 };

export function getConfig(db: Db, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setConfig(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO config (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export const getSpawnLocationId = (db: Db) => getConfig(db, 'spawn_location_id');
export const setSpawnLocationId = (db: Db, id: string) =>
  setConfig(db, 'spawn_location_id', id);
export const getErrorChannelId = (db: Db) => getConfig(db, 'error_channel_id');
export const setErrorChannelId = (db: Db, id: string) =>
  setConfig(db, 'error_channel_id', id);
export const getGmRoleId = (db: Db) => getConfig(db, 'gm_role_id');
export const setGmRoleId = (db: Db, id: string) => setConfig(db, 'gm_role_id', id);

export function getWorldCategoryIds(db: Db): string[] {
  const raw = getConfig(db, 'world_category_ids');
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export function addWorldCategory(db: Db, id: string): void {
  const set = new Set(getWorldCategoryIds(db));
  set.add(id);
  setConfig(db, 'world_category_ids', JSON.stringify([...set]));
}

export function removeWorldCategory(db: Db, id: string): void {
  const current = getWorldCategoryIds(db);
  if (!current.includes(id)) return;
  setConfig(db, 'world_category_ids', JSON.stringify(current.filter((c) => c !== id)));
}

export function getTravelDurations(db: Db): TravelDurations {
  const raw = getConfig(db, 'travel_durations');
  return raw
    ? { ...DEFAULT_DURATIONS, ...(JSON.parse(raw) as Partial<TravelDurations>) }
    : { ...DEFAULT_DURATIONS };
}

export function setTravelDuration(
  db: Db,
  method: TravelMethod,
  seconds: number,
): void {
  const next = { ...getTravelDurations(db), [method]: seconds };
  setConfig(db, 'travel_durations', JSON.stringify(next));
}
