import type { Db, PlayerRow } from '../../types.js';

export function createPlayer(
  db: Db,
  p: {
    userId: string;
    characterName: string;
    species: string;
    locationId: string | null;
    now: number;
  },
): void {
  db.prepare(
    `INSERT INTO players (user_id, character_name, species, current_location_id, state, created_at)
     VALUES (@userId, @characterName, @species, @locationId, 'active', @now)
     ON CONFLICT(user_id) DO UPDATE SET
       character_name = excluded.character_name,
       species = excluded.species,
       current_location_id = excluded.current_location_id,
       state = 'active'`,
  ).run(p);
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
  db.prepare(
    'UPDATE players SET current_location_id = ? WHERE user_id = ?',
  ).run(locationId, userId);
}

export function retirePlayer(db: Db, userId: string): void {
  db.prepare("UPDATE players SET state = 'retired' WHERE user_id = ?").run(userId);
}

export function listActivePlayersAt(db: Db, locationId: string): PlayerRow[] {
  return db
    .prepare(
      "SELECT * FROM players WHERE state = 'active' AND current_location_id = ?",
    )
    .all(locationId) as PlayerRow[];
}
