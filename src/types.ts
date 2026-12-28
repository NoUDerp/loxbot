import type {
  ChatInputCommandInteraction,
  Client,
  Collection,
  ContextMenuCommandBuilder,
  MessageContextMenuCommandInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import type DatabaseConstructor from 'better-sqlite3';

/** A single slash command: its definition plus the handler that runs it. */
export interface Command {
  data: SlashCommandBuilder | SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder;
  /**
   * The router defers every command's reply up front (within Discord's 3-second
   * window), so handlers must respond with interaction.editReply (never
   * interaction.reply / deferReply). The deferral is ephemeral by default; set
   * `ephemeral: false` for a command whose reply should be public.
   */
  ephemeral?: boolean;
  /**
   * false: the router doesn't defer, so the handler's first reply can be a form
   * (`/edit`, 2026-12-17). It must then answer within 3 seconds, with
   * interaction.reply or showModal.
   */
  defer?: false;
  /**
   * An action in the world (2026-12-21): typed in a place's channel, or a thread under it, where the
   * character isn't, the router refuses it privately and it doesn't run. Operators see every place.
   * A function when only some of the command does (`/cargo view` is a look, 2026-12-21).
   */
  actsInWorld?: true | ((interaction: ChatInputCommandInteraction) => boolean);
  execute: (interaction: ChatInputCommandInteraction) => Promise<void> | void;
}

/**
 * A message menu command (right-click a message → Apps), auto-discovered from
 * src/menus/. The router defers its reply (ephemeral) unless `defer: false` —
 * a command that opens a form must reply with the form itself.
 */
export interface MenuCommand {
  data: ContextMenuCommandBuilder;
  defer?: false;
  execute: (interaction: MessageContextMenuCommandInteraction) => Promise<void> | void;
}

/** Client extended with the in-memory command registry. */
export interface BotClient extends Client {
  commands: Collection<string, Command>;
  menus: Collection<string, MenuCommand>;
}

export type Db = DatabaseConstructor.Database;

export interface LocationRow {
  id: string;
  planet: string;
  place: string;
  name: string;
  state: 'active' | 'retired';
  biome: string | null;
  created_at: number;
}

export interface RouteRow {
  a_id: string;
  b_id: string;
  state: 'open' | 'cut';
  duration_override: number | null;
  methods: string;
  walk_seconds: number | null;
  vehicle_seconds: number | null;
  vehicle_fare: number | null;
}

export interface PlayerRow {
  user_id: string;
  character_name: string;
  species: string;
  current_location_id: string | null;
  state: 'active' | 'retired';
  imprisoned: 0 | 1;
  charge: string | null;
  created_at: number;
  balance: number;
  bio: string | null;
  pronouns: string | null;
  origin: string | null;
  demeanor: string | null;
  portrait_url: string | null;
  /** The narrator's approval of the profile, as JSON (src/ai/profile.ts). */
  profile_screen: string | null;
  /** 1 when the player's messages in game channels are reposted as their character (src/world/characterPosts.ts). */
  post_as_character: 0 | 1;
  /** The player's own narration language (a listed name, English included); null: the server's. */
  narration_language: string | null;
}

export interface TransitRow {
  user_id: string;
  from_id: string | null;
  to_id: string;
  method: string;
  depart_at: number;
  arrive_at: number;
}

export type NarrationKind = 'arrival' | 'departure' | 'weather' | 'encounter' | 'gift';

/**
 * Marks a game line as eligible for AI narration. `keep` lists the facts the
 * narration must repeat verbatim (names, destinations); lines without a hint are
 * always posted as written.
 */
export interface NarrationHint {
  kind: NarrationKind;
  keep: string[];
  /** The Discord user whose action caused the line: per-player AI limits, their profile and their narration language. None for weather. */
  actorId?: string;
  /** Other characters the event involves (a gift's recipient, 2026-12-21): their profiles and pronouns are given too. */
  with?: string[];
  /** Where the line posts, when not the place's channel (a room's thread): its own earlier lines are the scene so far. */
  sceneChannel?: string;
  /**
   * The line to post when it isn't narrated (narration off, or the plain line standing in): the canonical's words
   * with names escaped, so a name never shows as formatting. Absent: the canonical is posted (2026-12-21).
   */
  plain?: string;
  /**
   * What changed, at a glance (2026-12-21, `src/lib/changeSummary.ts`): shown in bold above the posted line, or
   * alone when it isn't narrated. For the post only: the narrator is never given it.
   */
  summary?: string;
}

export interface MovementDeps {
  db: Db;
  now(): number;
  grantView(userId: string, channelId: string): Promise<void>;
  revokeView(userId: string, channelId: string): Promise<void>;
  /** A card, never narrated by the AI (2026-12-28: a death); without one, `announce` posts the line plainly. */
  card?(channelId: string, text: string, extras: PostExtras): Promise<void>;
  announce(channelId: string, message: string, hint?: NarrationHint): Promise<void>;
  schedule(userId: string, delayMs: number, run: () => void): void;
  cancel(userId: string): void;
  /** Optional: immediately refresh a location's "who is here" roster. */
  refreshPresence?(locationId: string): Promise<void>;
  /** Optional: remove the user from any room threads they're a guest of at this location. */
  evictFromRooms?(userId: string, locationId: string): Promise<void>;
}

export interface WeatherConditionRow {
  name: string;
  emoji: string;
  travel_multiplier: number;
  blocks_travel: 0 | 1;
  combat_modifier: number;
  loot_modifier: number;
  discovery_modifier: number;
  description: string;
}

export interface BiomeConditionRow { biome: string; condition: string; base_weight: number; }
export interface TransitionRow { biome: string; from_condition: string; to_condition: string; weight: number; }

export interface LocationWeatherRow {
  location_id: string;
  condition: string;
  since: number;
  pinned_message_id: string | null;
}

export interface WeatherDeps {
  db: Db;
  now(): number;
  rng(): number;
  onChange(locationId: string, prev: string | null, next: string): Promise<void>;
}

export interface MapEntry {
  id: string;
  place: string;
  name: string;
  isCurrent: boolean;
  detail: 'clear' | 'murky';
  weather: { name: string; emoji: string } | null;
  /** Seconds to reach this neighbor (0 = instant), 'blocked' by weather, or null if not adjacent. */
  travel: number | 'blocked' | null;
}
export interface MapPlanet {
  planet: string;
  entries: MapEntry[];
}
export interface MapModel {
  characterName: string;
  species: string;
  currentLocationName: string | null;
  inTransitToName: string | null;
  arrivingInSeconds: number | null;
  planets: MapPlanet[];
}

export interface CharacterSheet {
  name: string;
  species: string;
  pronouns: string | null;
  origin: string | null;
  demeanor: string | null;
  bio: string | null;
  portraitUrl: string | null;
  balance: number;
  locationName: string | null;
  mood: Mood;
  /** The characters this one knows best (2026-12-17: per pair, src/world/familiarity.ts), best first. */
  knownBest: { name: string; points: number; tier: string }[];
}

export interface TransitRouteRow {
  id: string;
  hub_location_id: string;
  dest_location_id: string;
  vehicle_channel_id: string;
  flight_duration: number;
  departure_interval: number;
  boarding_window: number;
  next_departure_at: number;
  charter_fuel_cost?: number;
  rotation?: number;
}

export interface FlightRow {
  route_id: string;
  kind: string;
  phase: 'boarding' | 'in_flight';
  depart_at: number;
  arrive_at: number;
  message_id?: string | null;
}

export interface TransitDeps {
  db: Db;
  now(): number;
  grantView(userId: string, channelId: string): Promise<void>;
  revokeView(userId: string, channelId: string): Promise<void>;
  announce(channelId: string, message: string, extras?: PostExtras): Promise<void>;
  /** Optional: immediately refresh a location's "who is here" roster. */
  refreshPresence?(locationId: string): Promise<void>;
  /** Optional: bring a starport's departures board up to date (2026-12-17; it replaced the boarding post). */
  refreshBoard?(routeId: string, opts?: { force?: boolean }): Promise<void>;
  /** Optional: remove the user from any room threads they're a guest of at this location. */
  evictFromRooms?(userId: string, locationId: string): Promise<void>;
}

export interface ItemDefRow {
  id: string;
  name: string;
  description: string;
  rarity: string;
  value: number;
  kind: string;
  is_unique: 0 | 1;
  /** What one weighs, in grams (2026-12-21); a ship's is ignored (`unitWeight`). */
  weight_g: number;
}
export interface StackRow { holder_type: string; holder_id: string; item_id: string; quantity: number; }
export interface InstanceRow { instance_id: number; item_id: string; holder_type: string; holder_id: string; history: string; }
/** `ship`: a ship's hold (2026-12-21), by the ship's instance id, so its cargo goes wherever the ship does. */
export interface Holder { type: 'player' | 'location' | 'corpse' | 'ship'; id: string; }
export interface CorpseRow { id: number; location_id: string; owner_id: string; died_at: number; }

export interface BiomeResourceRow {
  biome: string;
  item_id: string;
  method: string;
  max_amount: number;
  regen_rate: number;
  extraction_rate: number;
  session_seconds: number;
}
export interface ResourceNodeRow { location_id: string; item_id: string; amount: number; last_update_at: number; }
export interface MiningSessionRow {
  player_id: string;
  location_id: string;
  item_id: string;
  method: string;
  started_at: number;
  ends_at: number;
  accrued: number;
}
export interface MiningDeps {
  db: Db;
  now(): number;
  /** A card (2026-12-28), with its icon line and the player to ping. */
  announce(channelId: string, message: string, extras?: PostExtras): Promise<void>;
}

/**
 * What a card carries besides its line (icons on every post that changes something, 2026-12-28): the bold icon line
 * on top (`src/lib/changeSummary.ts`), and whom to ping, mentioned above the card — no one else can be.
 */
export interface PostExtras {
  /**
   * What changed, at a glance (2026-12-21): code-written and already escaped, shown in bold on top, above the story or
   * the plain line standing in for it. Never kept for the scene so far, and never given to the narrator.
   */
  summary?: string;
  /** Mentioned above the card, the only ones who may be pinged. */
  ping?: string | readonly string[];
}

export interface TheftLogRow {
  id: number;
  thief_id: string;
  victim_id: string;
  location_id: string;
  caught: 0 | 1;
  at: number;
}
export type TradeItem =
  | { kind: 'stack'; itemId: string; qty: number }
  | { kind: 'instance'; instanceId: number };
export type StealOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'empty' }
  | { outcome: 'caught' }
  | { outcome: 'success' };

export interface RecipeRow { id: string; name: string; required_biome: string | null; }
export interface RecipeItemRow { recipe_id: string; role: string; item_id: string; qty: number; }

export interface ShopItemRow {
  location_id: string;
  item_id: string;
  buy_price: number | null;
  sell_price: number | null;
  stock: number;
  max_stock: number;
  restock_rate: number;
  last_update_at: number;
}

/** `hold_g`: what its hold takes, in grams (2026-12-21). */
export interface ShipSpecRow { item_id: string; fuel_multiplier: number; speed_multiplier: number; hold_g: number; }

export interface BiomeEncounterRow {
  id: string;
  biome: string;
  name: string;
  kind: string;
  success_chance: number;
  death_chance: number;
  max_spawns: number;
  regen_rate: number;
}
export interface EncounterLootRow { encounter_id: string; item_id: string; drop_chance: number; qty: number; }
export interface EncounterSpawnRow { location_id: string; encounter_id: string; count: number; last_update_at: number; }

/** So many of an item, from a win. */
export interface Loot { itemId: string; qty: number }
export type EncounterOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'escaped' }
  /** `left`: loot too heavy to carry, on the ground there (2026-12-21). */
  | { outcome: 'won'; drops: Loot[]; left: Loot[] }
  | { outcome: 'died'; corpseId: number; fromLocationId: string; respawnLocationId: string };

export interface WantedRow {
  user_id: string;
  crime: string;
  finable: 0 | 1;
  fine: number;
  victim_id: string | null;
  wanted_until: number;
  since: number;
}

export interface MoodRow {
  user_id: string;
  happiness: number;
  energy: number;
  comfort: number;
  sociability: number;
  last_play_at: number;
}
export interface Mood {
  happiness: number;
  energy: number;
  comfort: number;
  sociability: number;
}
export interface PlayerDripRow { user_id: string; window_start: number; earned: number; }
export interface ConsumableEffectRow {
  item_id: string;
  d_happiness: number;
  d_energy: number;
  d_comfort: number;
  d_sociability: number;
}

export interface RoomRow { thread_id: string; location_id: string; owner_id: string; name: string; locked: 0 | 1; }
export interface RoomKeyRow { thread_id: string; user_id: string; }

export type GambleOutcome =
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'won'; profit: number; balance: number; face: number }
  | { outcome: 'lost'; loss: number; balance: number; face: number };
