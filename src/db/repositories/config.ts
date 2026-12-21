import type { Db } from '../../types.js';

/** Default travel time (seconds) for a timed (cross-planet) hop. */
const DEFAULT_TRAVEL_SECONDS = 60;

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
export const getRespawnLocationId = (db: Db) => getConfig(db, 'respawn_location_id');
export const setRespawnLocationId = (db: Db, id: string) =>
  setConfig(db, 'respawn_location_id', id);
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

/** Travel time (seconds) for a timed (cross-planet) hop; same-planet hops are instant. */
export function getTravelSeconds(db: Db): number {
  const raw = getConfig(db, 'travel_seconds');
  const n = raw != null ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_TRAVEL_SECONDS;
}

export function setTravelSeconds(db: Db, seconds: number): void {
  setConfig(db, 'travel_seconds', String(seconds));
}

/** Default walk time (seconds) for an edge with no explicit walk_seconds. Reuses `travel_seconds`. */
export function getWalkSecondsDefault(db: Db): number {
  return getTravelSeconds(db);
}

export function getVehicleSecondsDefault(db: Db): number {
  const v = getConfig(db, 'vehicle_seconds_default');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 10;
}
export function setVehicleSecondsDefault(db: Db, seconds: number): void {
  setConfig(db, 'vehicle_seconds_default', String(seconds));
}

export function getVehicleFareDefault(db: Db): number {
  const v = getConfig(db, 'vehicle_fare_default');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 25;
}
export function setVehicleFareDefault(db: Db, fare: number): void {
  setConfig(db, 'vehicle_fare_default', String(fare));
}

/** What a character can carry, in kg (2026-12-21): `base`, and `perEnergy` more for each point of Energy. */
export function getCarryLimitKg(db: Db): { base: number; perEnergy: number } {
  const read = (key: string, fallback: number) => {
    const v = getConfig(db, key);
    const n = v != null ? Number(v) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return { base: read('carry_base_kg', 200), perEnergy: read('carry_per_energy_kg', 2) };
}
export function setCarryLimitKg(db: Db, set: { base?: number; perEnergy?: number }): void {
  if (set.base !== undefined) setConfig(db, 'carry_base_kg', String(set.base));
  if (set.perEnergy !== undefined) setConfig(db, 'carry_per_energy_kg', String(set.perEnergy));
}

export const getPrisonPlanet = (db: Db) => getConfig(db, 'prison_planet');
export const setPrisonPlanet = (db: Db, planet: string) => setConfig(db, 'prison_planet', planet);

export function getStealChance(db: Db): number {
  const v = getConfig(db, 'steal_chance');
  return v === undefined ? 0.5 : Number(v);
}
export function setStealChance(db: Db, value: number): void {
  setConfig(db, 'steal_chance', String(value));
}
export function getStealCooldownSeconds(db: Db): number {
  const v = getConfig(db, 'steal_cooldown_seconds');
  return v === undefined ? 300 : Number(v);
}
export function setStealCooldownSeconds(db: Db, value: number): void {
  setConfig(db, 'steal_cooldown_seconds', String(value));
}

export function getPrisonCells(db: Db): string[] {
  const raw = getConfig(db, 'prison_spawn_locations');
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export function addPrisonCell(db: Db, id: string): void {
  const set = new Set(getPrisonCells(db));
  set.add(id);
  setConfig(db, 'prison_spawn_locations', JSON.stringify([...set]));
}

export function removePrisonCell(db: Db, id: string): void {
  const next = getPrisonCells(db).filter((c) => c !== id);
  setConfig(db, 'prison_spawn_locations', JSON.stringify(next));
}

export function getShopBuyMarkup(db: Db): number {
  const v = getConfig(db, 'shop_buy_markup');
  return v === undefined ? 1.0 : Number(v);
}
export function setShopBuyMarkup(db: Db, value: number): void {
  setConfig(db, 'shop_buy_markup', String(value));
}
export function getShopSellPayout(db: Db): number {
  const v = getConfig(db, 'shop_sell_payout');
  return v === undefined ? 0.5 : Number(v);
}
export function setShopSellPayout(db: Db, value: number): void {
  setConfig(db, 'shop_sell_payout', String(value));
}

export function getFuelItemId(db: Db): string | undefined {
  return getConfig(db, 'fuel_item_id');
}
export function setFuelItemId(db: Db, itemId: string): void {
  setConfig(db, 'fuel_item_id', itemId);
}

export const getWantedRoleId = (db: Db) => getConfig(db, 'wanted_role_id');
export const setWantedRoleId = (db: Db, id: string) =>
  setConfig(db, 'wanted_role_id', id);

export function getWantedDurationMs(db: Db): number {
  const v = getConfig(db, 'wanted_duration_ms');
  return v === undefined ? 3600000 : Number(v);
}
export function setWantedDurationMs(db: Db, value: number): void {
  setConfig(db, 'wanted_duration_ms', String(value));
}

export function getWantedFine(db: Db): number {
  const v = getConfig(db, 'wanted_fine');
  return v === undefined ? 100 : Number(v);
}
export function setWantedFine(db: Db, value: number): void {
  setConfig(db, 'wanted_fine', String(value));
}

export function getWantedRestitutionPct(db: Db): number {
  const v = getConfig(db, 'wanted_restitution_pct');
  return v === undefined ? 50 : Number(v);
}
export function setWantedRestitutionPct(db: Db, value: number): void {
  setConfig(db, 'wanted_restitution_pct', String(value));
}

export function getStarterBalance(db: Db): number {
  const v = getConfig(db, 'starter_balance');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 1000;
}
export function setStarterBalance(db: Db, amount: number): void {
  setConfig(db, 'starter_balance', String(amount));
}

export const getOrientationChannelId = (db: Db) => getConfig(db, 'orientation_channel_id');
/** The standing Begin Orientation message, so posting it again can delete the old one. */
export function getOrientationButton(db: Db): { channelId: string; messageId: string } | null {
  const [channelId, messageId] = (getConfig(db, 'orientation_button') ?? '').split(':');
  return channelId && messageId ? { channelId, messageId } : null;
}
export const setOrientationButton = (db: Db, channelId: string, messageId: string) =>
  setConfig(db, 'orientation_button', `${channelId}:${messageId}`);
export const setOrientationChannelId = (db: Db, id: string) =>
  setConfig(db, 'orientation_channel_id', id);

const TRAIT_DEFAULTS: Record<'pronouns' | 'origin' | 'demeanor', string[]> = {
  pronouns: ['they/them', 'she/her', 'he/him', 'it/its', 'any'],
  origin: ['Orass-born', 'Stationer', 'Drifter', 'Corebred', 'Unknown'],
  demeanor: ['Guarded', 'Warm', 'Brash', 'Aloof', 'Curious', 'Weary'],
};

export function getTraitOptions(db: Db, field: 'pronouns' | 'origin' | 'demeanor'): string[] {
  const raw = getConfig(db, `trait_options_${field}`);
  if (!raw) return TRAIT_DEFAULTS[field];
  const parsed = JSON.parse(raw) as string[];
  return parsed.length ? parsed : TRAIT_DEFAULTS[field];
}
export function setTraitOptions(db: Db, field: 'pronouns' | 'origin' | 'demeanor', options: string[]): void {
  setConfig(db, `trait_options_${field}`, JSON.stringify(options));
}

export function getPlayCooldownSeconds(db: Db): number {
  const v = getConfig(db, 'play_cooldown_seconds');
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 300;
}
export function setPlayCooldownSeconds(db: Db, seconds: number): void {
  setConfig(db, 'play_cooldown_seconds', String(seconds));
}

export function getHouseEdge(db: Db): number {
  const v = getConfig(db, 'house_edge');
  return v === undefined ? 0.05 : Number(v);
}
export function setHouseEdge(db: Db, value: number): void {
  setConfig(db, 'house_edge', String(value));
}

function intConfig(db: Db, key: string, def: number): number {
  const v = getConfig(db, key);
  const n = v != null ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : def;
}
export const getDripAmount = (db: Db) => intConfig(db, 'drip_amount', 5);
export const setDripAmount = (db: Db, v: number) => setConfig(db, 'drip_amount', String(v));
export const getDripCapPerWindow = (db: Db) => intConfig(db, 'drip_cap_per_window', 50);
export const setDripCapPerWindow = (db: Db, v: number) => setConfig(db, 'drip_cap_per_window', String(v));
export const getDripWindowSeconds = (db: Db) => intConfig(db, 'drip_window_seconds', 3600);
export const setDripWindowSeconds = (db: Db, v: number) => setConfig(db, 'drip_window_seconds', String(v));

export function getGamblingLocationIds(db: Db): string[] {
  const raw = getConfig(db, 'gambling_location_ids');
  return raw ? (JSON.parse(raw) as string[]) : [];
}
export function addGamblingLocation(db: Db, id: string): void {
  const set = new Set(getGamblingLocationIds(db));
  set.add(id);
  setConfig(db, 'gambling_location_ids', JSON.stringify([...set]));
}
export function removeGamblingLocation(db: Db, id: string): void {
  const next = getGamblingLocationIds(db).filter((x) => x !== id);
  setConfig(db, 'gambling_location_ids', JSON.stringify(next));
}
export function isGamblingLocation(db: Db, locationId: string | null | undefined): boolean {
  return locationId != null && getGamblingLocationIds(db).includes(locationId);
}

// The three Administration AI characters: The Curious (public world voice),
// The Order (reserved MUD/law voice), The Safety (private mod-feed / watcher).
export const getWorldAiName = (db: Db): string => getConfig(db, 'world_ai_name') ?? 'The Curious';
export const setWorldAiName = (db: Db, name: string): void => setConfig(db, 'world_ai_name', name);

/**
 * The bot's own display name on this server (2026-12-17, the user: "rename my
 * bot 'Roleplay' instead of 'The Curious'"), apart from the narrator's
 * in-story name, which stays. Unset: the bot wears the narrator's name.
 */
export const getBotName = (db: Db): string | undefined => getConfig(db, 'bot_name') || undefined;
export function setBotName(db: Db, name: string | null): void {
  if (name) setConfig(db, 'bot_name', name);
  else db.prepare("DELETE FROM config WHERE key = 'bot_name'").run();
}

/** The reserved MUD/law voice ("The Order"); unused until a second voice ships. */
export const getMudAiName = (db: Db): string => getConfig(db, 'mud_ai_name') ?? 'The Order';
export const setMudAiName = (db: Db, name: string): void => setConfig(db, 'mud_ai_name', name);

/** The private mod-feed / watcher voice ("The Safety"). */
export const getSafetyAiName = (db: Db): string => getConfig(db, 'safety_ai_name') ?? 'The Safety';
export const setSafetyAiName = (db: Db, name: string): void => setConfig(db, 'safety_ai_name', name);

export const getModFeedChannelId = (db: Db): string | undefined => getConfig(db, 'mod_feed_channel_id');
export const setModFeedChannelId = (db: Db, id: string): void => setConfig(db, 'mod_feed_channel_id', id);

export function getVoiceName(db: Db, which: 'world' | 'mud' = 'world'): string {
  return which === 'mud' ? getMudAiName(db) : getWorldAiName(db);
}

/** Characters post their players' messages on this server: on unless a GM has turned it off (opt-out since 2026-12-17). */
export const isCharacterPostsEnabled = (db: Db): boolean => getConfig(db, 'character_posts') !== '0';
export const setCharacterPostsEnabled = (db: Db, on: boolean): void => setConfig(db, 'character_posts', on ? '1' : '0');
