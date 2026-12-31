import { unescapeMarkdown } from '../lib/plainName.js';
import type { Db } from '../types.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS species (
  name TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  planet TEXT NOT NULL,
  place TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active',
  biome TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS routes (
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  state TEXT NOT NULL,
  duration_override INTEGER,
  methods TEXT NOT NULL DEFAULT 'walk',
  walk_seconds INTEGER,
  vehicle_seconds INTEGER,
  vehicle_fare INTEGER,
  PRIMARY KEY (a_id, b_id)
);
CREATE TABLE IF NOT EXISTS players (
  user_id TEXT PRIMARY KEY,
  character_name TEXT NOT NULL,
  species TEXT NOT NULL,
  current_location_id TEXT,
  state TEXT NOT NULL DEFAULT 'active',
  imprisoned INTEGER NOT NULL DEFAULT 0,
  charge TEXT,
  created_at INTEGER NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0,
  bio TEXT,
  pronouns TEXT,
  origin TEXT,
  demeanor TEXT,
  portrait_url TEXT,
  profile_screen TEXT,
  post_as_character INTEGER NOT NULL DEFAULT 1,
  narration_language TEXT
);
CREATE TABLE IF NOT EXISTS transits (
  user_id TEXT PRIMARY KEY,
  from_id TEXT,
  to_id TEXT NOT NULL,
  method TEXT NOT NULL,
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS weather_conditions (
  name TEXT PRIMARY KEY,
  emoji TEXT NOT NULL DEFAULT '',
  travel_multiplier REAL NOT NULL DEFAULT 1.0,
  blocks_travel INTEGER NOT NULL DEFAULT 0,
  combat_modifier REAL NOT NULL DEFAULT 1.0,
  loot_modifier REAL NOT NULL DEFAULT 1.0,
  discovery_modifier REAL NOT NULL DEFAULT 1.0,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS biomes (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS biome_conditions (
  biome TEXT NOT NULL,
  condition TEXT NOT NULL,
  base_weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (biome, condition)
);
CREATE TABLE IF NOT EXISTS weather_transitions (
  biome TEXT NOT NULL,
  from_condition TEXT NOT NULL,
  to_condition TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (biome, from_condition, to_condition)
);
CREATE TABLE IF NOT EXISTS planet_climates (
  planet TEXT PRIMARY KEY,
  default_biome TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS location_weather (
  location_id TEXT PRIMARY KEY,
  condition TEXT NOT NULL,
  since INTEGER NOT NULL,
  pinned_message_id TEXT
);
CREATE TABLE IF NOT EXISTS player_discoveries (
  user_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  discovered_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, location_id)
);
CREATE TABLE IF NOT EXISTS transit_routes (
  id TEXT PRIMARY KEY,
  hub_location_id TEXT NOT NULL,
  dest_location_id TEXT NOT NULL,
  vehicle_channel_id TEXT NOT NULL,
  flight_duration INTEGER NOT NULL,
  departure_interval INTEGER NOT NULL,
  boarding_window INTEGER NOT NULL,
  next_departure_at INTEGER NOT NULL,
  charter_fuel_cost INTEGER NOT NULL DEFAULT 0,
  rotation INTEGER NOT NULL DEFAULT 0
);
-- A starport's departures board (2026-12-17): its one message, and the text and
-- button state last posted, so an unchanged board costs no Discord calls.
CREATE TABLE IF NOT EXISTS starport_boards (
  route_id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  content TEXT NOT NULL
);
-- A seat booked ahead on a starport's next shuttle (2026-12-17): one per player;
-- moved onto the passenger list (flight_passengers) when that shuttle starts boarding.
CREATE TABLE IF NOT EXISTS shuttle_bookings (
  user_id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL,
  dest_location_id TEXT,
  booked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS flights (
  route_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'scheduled',
  phase TEXT NOT NULL,
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL,
  message_id TEXT
);
CREATE TABLE IF NOT EXISTS flight_passengers (
  route_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (route_id, user_id)
);
CREATE TABLE IF NOT EXISTS item_defs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT 'common',
  value INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'material',
  is_unique INTEGER NOT NULL DEFAULT 0,
  weight_g INTEGER NOT NULL DEFAULT 1000
);
CREATE TABLE IF NOT EXISTS inventory_stacks (
  holder_type TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (holder_type, holder_id, item_id)
);
CREATE TABLE IF NOT EXISTS item_instances (
  instance_id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  holder_type TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  history TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS biome_resources (
  biome TEXT NOT NULL,
  item_id TEXT NOT NULL,
  method TEXT NOT NULL,
  max_amount REAL NOT NULL,
  regen_rate REAL NOT NULL,
  extraction_rate REAL NOT NULL,
  session_seconds INTEGER NOT NULL,
  PRIMARY KEY (biome, item_id)
);
CREATE TABLE IF NOT EXISTS resource_nodes (
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  amount REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, item_id)
);
CREATE TABLE IF NOT EXISTS mining_sessions (
  player_id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  method TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  accrued REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS theft_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thief_id TEXT NOT NULL,
  victim_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  caught INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  required_biome TEXT
);
CREATE TABLE IF NOT EXISTS recipe_items (
  recipe_id TEXT NOT NULL,
  role TEXT NOT NULL,
  item_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, role, item_id)
);
CREATE TABLE IF NOT EXISTS shop_items (
  location_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  buy_price INTEGER,
  sell_price INTEGER,
  stock REAL NOT NULL,
  max_stock REAL NOT NULL,
  restock_rate REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, item_id)
);
CREATE TABLE IF NOT EXISTS ship_specs (
  item_id TEXT PRIMARY KEY,
  fuel_multiplier REAL NOT NULL,
  speed_multiplier REAL NOT NULL,
  hold_g INTEGER NOT NULL DEFAULT 10000000
);
CREATE TABLE IF NOT EXISTS corpses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  died_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS biome_encounters (
  id TEXT PRIMARY KEY,
  biome TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  success_chance REAL NOT NULL,
  death_chance REAL NOT NULL,
  max_spawns REAL NOT NULL,
  regen_rate REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS encounter_loot (
  encounter_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  drop_chance REAL NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (encounter_id, item_id)
);
CREATE TABLE IF NOT EXISTS encounter_spawns (
  location_id TEXT NOT NULL,
  encounter_id TEXT NOT NULL,
  count REAL NOT NULL,
  last_update_at INTEGER NOT NULL,
  PRIMARY KEY (location_id, encounter_id)
);
CREATE TABLE IF NOT EXISTS wanted (
  user_id TEXT PRIMARY KEY,
  crime TEXT NOT NULL,
  finable INTEGER NOT NULL,
  fine INTEGER NOT NULL,
  victim_id TEXT,
  wanted_until INTEGER NOT NULL,
  since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accusations (
  accuser_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS presence (
  location_id TEXT PRIMARY KEY,
  message_id TEXT,
  roster TEXT NOT NULL DEFAULT ''
);
-- How well one character knows another (2026-12-17, per pair: what /look tells).
-- Points 0–100; a missing row is 0, a stranger. Goes, both ways, when either starts over or leaves.
CREATE TABLE IF NOT EXISTS familiarity (
  user_id TEXT NOT NULL,
  other_id TEXT NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (user_id, other_id)
);
-- What familiarity grew from, so nothing counts twice: a look (key: the UTC day), time together or an
-- interaction (key: the UTC hour). Pruned after two days.
CREATE TABLE IF NOT EXISTS familiarity_gains (
  user_id TEXT NOT NULL,
  other_id TEXT NOT NULL,
  source TEXT NOT NULL,
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (user_id, other_id, source, key)
);
CREATE INDEX IF NOT EXISTS familiarity_gains_at ON familiarity_gains (at);
-- Who was last active in which channel (a place's, or a room there): time together. Pruned after an hour.
CREATE TABLE IF NOT EXISTS scene_activity (
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);
-- Skills (2026-12-17: Perception). Unused since Perception became per pair (familiarity, the same day);
-- kept so no data is dropped. Old look rows in skill_gains are still pruned.
CREATE TABLE IF NOT EXISTS player_skills (
  user_id TEXT NOT NULL,
  skill TEXT NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (user_id, skill)
);
-- What a skill has gained from, so nothing counts twice: a look at a character
-- (key: their user id, per UTC day; pruned after two days) or a place first
-- stood in (key: the location id; day '').
CREATE TABLE IF NOT EXISTS skill_gains (
  user_id TEXT NOT NULL,
  skill TEXT NOT NULL,
  source TEXT NOT NULL,
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (user_id, skill, source, key, day)
);
CREATE TABLE IF NOT EXISTS player_mood (
  user_id TEXT PRIMARY KEY,
  happiness INTEGER NOT NULL DEFAULT 50,
  energy INTEGER NOT NULL DEFAULT 50,
  comfort INTEGER NOT NULL DEFAULT 50,
  sociability INTEGER NOT NULL DEFAULT 50,
  last_play_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS player_drip (
  user_id TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL DEFAULT 0,
  earned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS consumable_effects (
  item_id TEXT PRIMARY KEY,
  d_happiness INTEGER NOT NULL DEFAULT 0,
  d_energy INTEGER NOT NULL DEFAULT 0,
  d_comfort INTEGER NOT NULL DEFAULT 0,
  d_sociability INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rooms (
  thread_id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS room_keys (
  thread_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (thread_id, user_id)
);
-- Which private room a character is in (2026-12-20): where they last acted. Read through currentRoom, which checks it.
CREATE TABLE IF NOT EXISTS room_presence (
  user_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  location_id TEXT,
  input TEXT,
  output TEXT,
  verdict TEXT,
  outcome TEXT NOT NULL,
  message_id TEXT
);
CREATE INDEX IF NOT EXISTS ai_audit_at ON ai_audit (at);
CREATE TABLE IF NOT EXISTS character_posts (
  message_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS character_posts_at ON character_posts (at);
CREATE TABLE IF NOT EXISTS scene_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL UNIQUE,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'narration',
  author_id TEXT,
  screened TEXT,
  folded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS scene_lines_place ON scene_lines (channel_id, at);
-- Story memory (2026-12-27): a place's story notes (a JSON array of bullets) and its line in the world events.
CREATE TABLE IF NOT EXISTS story_notes (
  channel_id TEXT PRIMARY KEY,
  notes TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  retry_after_line INTEGER
);
CREATE TABLE IF NOT EXISTS world_events (
  channel_id TEXT PRIMARY KEY,
  line TEXT NOT NULL,
  at INTEGER NOT NULL
);
`;

/** Create all tables if they do not exist. Safe to call repeatedly. */
export function applySchema(db: Db): void {
  db.exec(SCHEMA);
  // Additive migration (2026-12-27, story memory): a scene line's kind, author, screening verdict and folded flag.
  const sceneCols = (db.prepare('PRAGMA table_info(scene_lines)').all() as { name: string }[]).map((c) => c.name);
  if (!sceneCols.includes('kind')) db.exec("ALTER TABLE scene_lines ADD COLUMN kind TEXT NOT NULL DEFAULT 'narration'");
  if (!sceneCols.includes('author_id')) db.exec('ALTER TABLE scene_lines ADD COLUMN author_id TEXT');
  if (!sceneCols.includes('screened')) db.exec('ALTER TABLE scene_lines ADD COLUMN screened TEXT');
  if (!sceneCols.includes('folded')) db.exec('ALTER TABLE scene_lines ADD COLUMN folded INTEGER NOT NULL DEFAULT 0');
  // Additive migration: add locations.biome if an older DB predates it.
  const hasBiome = (db.prepare('PRAGMA table_info(locations)').all() as { name: string }[])
    .some((c) => c.name === 'biome');
  if (!hasBiome) db.exec('ALTER TABLE locations ADD COLUMN biome TEXT');
  // Additive migration: add players.imprisoned and players.charge if an older DB predates them.
  // Where a booked seat was promised to fly (review, 2026-12-17); null on a booking made before.
  const bookingCols = (db.prepare('PRAGMA table_info(shuttle_bookings)').all() as { name: string }[]).map((c) => c.name);
  if (!bookingCols.includes('dest_location_id')) db.exec('ALTER TABLE shuttle_bookings ADD COLUMN dest_location_id TEXT');
  const playerCols = (db.prepare('PRAGMA table_info(players)').all() as { name: string }[]).map((c) => c.name);
  if (!playerCols.includes('imprisoned')) db.exec('ALTER TABLE players ADD COLUMN imprisoned INTEGER NOT NULL DEFAULT 0');
  if (!playerCols.includes('charge')) db.exec('ALTER TABLE players ADD COLUMN charge TEXT');
  if (!playerCols.includes('balance')) db.exec('ALTER TABLE players ADD COLUMN balance INTEGER NOT NULL DEFAULT 0');
  if (!playerCols.includes('bio')) db.exec('ALTER TABLE players ADD COLUMN bio TEXT');
  if (!playerCols.includes('pronouns')) db.exec('ALTER TABLE players ADD COLUMN pronouns TEXT');
  if (!playerCols.includes('origin')) db.exec('ALTER TABLE players ADD COLUMN origin TEXT');
  if (!playerCols.includes('demeanor')) db.exec('ALTER TABLE players ADD COLUMN demeanor TEXT');
  if (!playerCols.includes('portrait_url')) db.exec('ALTER TABLE players ADD COLUMN portrait_url TEXT');
  if (!playerCols.includes('profile_screen')) db.exec('ALTER TABLE players ADD COLUMN profile_screen TEXT');
  if (!playerCols.includes('post_as_character')) db.exec('ALTER TABLE players ADD COLUMN post_as_character INTEGER NOT NULL DEFAULT 1');
  // One-time (2026-12-17): character posts became opt-out. Where the server switch
  // was never set, no player ever saw the button, so none chose: switch them all on.
  // Where it was set, players could have turned it off, so leave them alone.
  if (!db.prepare("SELECT 1 FROM config WHERE key = 'post_as_character_opt_out'").get()) {
    db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM config WHERE key = 'character_posts'").get()) db.exec('UPDATE players SET post_as_character = 1');
      db.prepare("INSERT INTO config (key, value) VALUES ('post_as_character_opt_out', '1')").run();
    })();
  }
  if (!playerCols.includes('narration_language')) db.exec('ALTER TABLE players ADD COLUMN narration_language TEXT');
  // Additive migration: add transit_routes.charter_fuel_cost / rotation if an older DB predates them.
  const routeCols = (db.prepare('PRAGMA table_info(transit_routes)').all() as { name: string }[]).map((c) => c.name);
  if (!routeCols.includes('charter_fuel_cost')) db.exec('ALTER TABLE transit_routes ADD COLUMN charter_fuel_cost INTEGER NOT NULL DEFAULT 0');
  if (!routeCols.includes('rotation')) db.exec('ALTER TABLE transit_routes ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0');
  // Additive migration: add flights.message_id if an older DB predates it.
  const flightCols = (db.prepare('PRAGMA table_info(flights)').all() as { name: string }[]).map((c) => c.name);
  if (!flightCols.includes('message_id')) db.exec('ALTER TABLE flights ADD COLUMN message_id TEXT');
  // Additive migration: edge columns on routes (methods/walk/vehicle/fare).
  const routeEdgeCols = (db.prepare('PRAGMA table_info(routes)').all() as { name: string }[]).map((c) => c.name);
  if (!routeEdgeCols.includes('methods')) db.exec("ALTER TABLE routes ADD COLUMN methods TEXT NOT NULL DEFAULT 'walk'");
  if (!routeEdgeCols.includes('walk_seconds')) db.exec('ALTER TABLE routes ADD COLUMN walk_seconds INTEGER');
  if (!routeEdgeCols.includes('vehicle_seconds')) db.exec('ALTER TABLE routes ADD COLUMN vehicle_seconds INTEGER');
  if (!routeEdgeCols.includes('vehicle_fare')) db.exec('ALTER TABLE routes ADD COLUMN vehicle_fare INTEGER');
  // Additive migration (2026-12-21): what an item weighs (1 kg) and what a ship's hold takes (10,000 kg), in grams.
  const itemCols = (db.prepare('PRAGMA table_info(item_defs)').all() as { name: string }[]).map((c) => c.name);
  if (!itemCols.includes('weight_g')) db.exec('ALTER TABLE item_defs ADD COLUMN weight_g INTEGER NOT NULL DEFAULT 1000');
  const shipCols = (db.prepare('PRAGMA table_info(ship_specs)').all() as { name: string }[]).map((c) => c.name);
  if (!shipCols.includes('hold_g')) db.exec('ALTER TABLE ship_specs ADD COLUMN hold_g INTEGER NOT NULL DEFAULT 10000000');
  // One-time (review, 2026-12-30): story memory keeps names as typed since then; narrated lines, the narrator's notes
  // and world lines saved before kept the escapes a posted line puts before names. Unescaped once (user_version 1).
  // A player's words and a GM's notes are left as written; world lines don't say who wrote them, so a GM's is
  // unescaped too.
  if (!storyMemoryDone(db)) unescapeStoryMemory(db);
}

/**
 * Whether the one-time unescape has run: `user_version` 1 or more. A later migration that raises `user_version` must
 * run after it (seventh review, 2026-12-31).
 */
export const storyMemoryDone = (db: Db): boolean => (db.pragma('user_version', { simple: true }) as number) >= 1;

/** How often a world whose clean-up failed tries it again, while it runs (seventh review, 2026-12-31). */
export const STORY_RETRY_MS = 5 * 60_000;
const lastTry = new WeakMap<Db, number>();

/**
 * Whether the narrator's story memory may be saved to: not until the one-time unescape has run (sixth review,
 * 2026-12-31). Until then the narrator's own lines aren't kept, no fold runs and no GM edit is saved, so the retry finds
 * nothing saved as typed to spoil; players' posts are still kept (the clean-up never touches them). While it waits,
 * the clean-up is tried again here, at most every STORY_RETRY_MS (seventh review).
 */
export function storyMemoryReady(db: Db): boolean {
  if (storyMemoryDone(db)) return true;
  if (Date.now() - (lastTry.get(db) ?? -Infinity) < STORY_RETRY_MS) return false;
  unescapeStoryMemory(db);
  return storyMemoryDone(db);
}

/**
 * The one-time unescape, all or nothing: the version is checked again inside a write transaction, so two opens at once
 * can't both run it (review, 2026-12-30). A failure leaves everything as it was; the world still opens, its story
 * memory paused, and it is tried again (`storyMemoryReady`). Exported for its tests.
 */
export function unescapeStoryMemory(db: Db): void {
  lastTry.set(db, Date.now());
  try {
    db.transaction(() => {
      if (storyMemoryDone(db)) return;
      const line = db.prepare('UPDATE scene_lines SET text = ? WHERE id = ?');
      for (const r of db.prepare("SELECT id, text FROM scene_lines WHERE kind = 'narration'").all() as { id: number; text: string }[]) {
        const t = unescapeMarkdown(r.text);
        if (t !== r.text) line.run(t, r.id);
      }
      const notes = db.prepare('UPDATE story_notes SET notes = ? WHERE channel_id = ?');
      for (const r of db.prepare("SELECT channel_id, notes FROM story_notes WHERE updated_by = 'ai'").all() as { channel_id: string; notes: string }[]) {
        let list: unknown;
        try { list = JSON.parse(r.notes); } catch { continue; }
        if (!Array.isArray(list)) continue;
        const json = JSON.stringify(list.map((n) => (typeof n === 'string' ? unescapeMarkdown(n) : n)));
        if (json !== r.notes) notes.run(json, r.channel_id);
      }
      const world = db.prepare('UPDATE world_events SET line = ? WHERE channel_id = ?');
      for (const r of db.prepare('SELECT channel_id, line FROM world_events').all() as { channel_id: string; line: string }[]) {
        const t = unescapeMarkdown(r.line);
        if (t !== r.line) world.run(t, r.channel_id);
      }
      db.prepare("DELETE FROM config WHERE key = 'story_unescape_before'").run(); // left by an older build (fifth review's)
      db.pragma('user_version = 1');
    }).immediate();
  } catch (err) {
    console.warn(`Story memory in ${db.name} not unescaped, and paused; trying again in ${STORY_RETRY_MS / 60_000} minutes:`, err);
  }
}
