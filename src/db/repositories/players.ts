import type { Db, PlayerRow } from '../../types.js';

export function createPlayer(
  db: Db,
  p: {
    userId: string;
    characterName: string;
    species: string;
    locationId: string | null;
    now: number;
    imprisoned?: boolean;
    charge?: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO players (user_id, character_name, species, current_location_id, state, imprisoned, charge, created_at, post_as_character)
     VALUES (@userId, @characterName, @species, @locationId, 'active', @imprisoned, @charge, @now, 1)
     ON CONFLICT(user_id) DO UPDATE SET
       character_name = excluded.character_name,
       species = excluded.species,
       current_location_id = excluded.current_location_id,
       state = 'active',
       imprisoned = excluded.imprisoned,
       charge = excluded.charge,
       created_at = excluded.created_at`,
  ).run({ ...p, imprisoned: p.imprisoned ? 1 : 0, charge: p.charge ?? null });
  // A new start is never inside a private room (2026-12-20).
  db.prepare('DELETE FROM room_presence WHERE user_id = ?').run(p.userId);
}

export function setImprisoned(db: Db, userId: string, imprisoned: boolean, charge: string | null = null): void {
  db.prepare('UPDATE players SET imprisoned = ?, charge = ? WHERE user_id = ?').run(imprisoned ? 1 : 0, charge, userId);
}

export function getPlayer(db: Db, userId: string): PlayerRow | undefined {
  return db.prepare('SELECT * FROM players WHERE user_id = ?').get(userId) as
    | PlayerRow
    | undefined;
}

export function setPlayerLocation(
  db: Db,
  userId: string,
  locationId: string | null,
): void {
  // Any change of place leaves a private room (2026-12-20): arriving is always in the main area.
  db.prepare('DELETE FROM room_presence WHERE user_id = ?').run(userId);
  db.prepare(
    'UPDATE players SET current_location_id = ? WHERE user_id = ?',
  ).run(locationId, userId);
}

export function retirePlayer(db: Db, userId: string): void {
  db.prepare("UPDATE players SET state = 'retired' WHERE user_id = ?").run(userId);
  db.prepare('DELETE FROM room_presence WHERE user_id = ?').run(userId);
}

/** Every living character in this world, wherever they are (2026-12-21: a /do naming someone who isn't here). */
export function listActiveCharacters(db: Db): { userId: string; name: string }[] {
  return (db.prepare("SELECT user_id, character_name FROM players WHERE state = 'active'").all() as { user_id: string; character_name: string }[])
    .map((p) => ({ userId: p.user_id, name: p.character_name }));
}

export function listActivePlayersAt(db: Db, locationId: string): PlayerRow[] {
  return db
    .prepare(
      "SELECT * FROM players WHERE state = 'active' AND current_location_id = ?",
    )
    .all(locationId) as PlayerRow[];
}

export function getBalance(db: Db, userId: string): number {
  const row = db.prepare('SELECT balance FROM players WHERE user_id = ?').get(userId) as { balance: number } | undefined;
  return row?.balance ?? 0;
}

export function addBalance(db: Db, userId: string, delta: number): void {
  db.prepare('UPDATE players SET balance = balance + ? WHERE user_id = ?').run(delta, userId);
}

export function setBalance(db: Db, userId: string, amount: number): void {
  db.prepare('UPDATE players SET balance = ? WHERE user_id = ?').run(amount, userId);
}

export function getCharacterProfile(
  db: Db,
  userId: string,
): { bio: string | null; pronouns: string | null; origin: string | null; demeanor: string | null; portrait_url: string | null } | undefined {
  return db
    .prepare('SELECT bio, pronouns, origin, demeanor, portrait_url FROM players WHERE user_id = ?')
    .get(userId) as
    | { bio: string | null; pronouns: string | null; origin: string | null; demeanor: string | null; portrait_url: string | null }
    | undefined;
}

export function setCharacterProfile(
  db: Db,
  userId: string,
  fields: { name?: string; bio?: string | null; pronouns?: string | null; origin?: string | null; demeanor?: string | null; portraitUrl?: string | null },
): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const map: [keyof typeof fields, string][] = [
    ['name', 'character_name'], ['bio', 'bio'], ['pronouns', 'pronouns'],
    ['origin', 'origin'], ['demeanor', 'demeanor'], ['portraitUrl', 'portrait_url'],
  ];
  for (const [key, col] of map) {
    if (fields[key] !== undefined) { sets.push(`${col} = ?`); vals.push(fields[key]); }
  }
  if (sets.length === 0) return;
  vals.push(userId);
  db.prepare(`UPDATE players SET ${sets.join(', ')} WHERE user_id = ?`).run(...vals);
}

/** A species picked again (2026-12-17, `/profile`); the caller checks it is on the server's list. */
export function setSpecies(db: Db, userId: string, species: string): void {
  db.prepare('UPDATE players SET species = ? WHERE user_id = ?').run(species, userId);
}

/** The narrator's screen record for a player's profile (JSON owned by src/ai/profile.ts), or null. */
export function getProfileScreen(db: Db, userId: string): string | null {
  const row = db.prepare('SELECT profile_screen FROM players WHERE user_id = ?').get(userId) as { profile_screen: string | null } | undefined;
  return row?.profile_screen ?? null;
}

export function setProfileScreen(db: Db, userId: string, record: string): void {
  db.prepare('UPDATE players SET profile_screen = ? WHERE user_id = ?').run(record, userId);
}

/** The player's own narration language as stored (a listed name, English included), or null for the server's. */
export function getPlayerNarrationLanguage(db: Db, userId: string): string | null {
  const row = db.prepare('SELECT narration_language FROM players WHERE user_id = ?').get(userId) as { narration_language: string | null } | undefined;
  return row?.narration_language ?? null;
}

/** Set by the player (`/character language`); callers pass a listed name or null. Kept when they register a new character. */
export function setPlayerNarrationLanguage(db: Db, userId: string, language: string | null): void {
  db.prepare('UPDATE players SET narration_language = ? WHERE user_id = ?').run(language, userId);
}

/** Whether the player's messages in game channels are reposted as their character. */
export function setPostAsCharacter(db: Db, userId: string, on: boolean): void {
  db.prepare('UPDATE players SET post_as_character = ? WHERE user_id = ?').run(on ? 1 : 0, userId);
}
