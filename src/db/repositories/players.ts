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
    `INSERT INTO players (user_id, character_name, species, current_location_id, state, imprisoned, charge, created_at)
     VALUES (@userId, @characterName, @species, @locationId, 'active', @imprisoned, @charge, @now)
     ON CONFLICT(user_id) DO UPDATE SET
       character_name = excluded.character_name,
       species = excluded.species,
       current_location_id = excluded.current_location_id,
       state = 'active',
       imprisoned = excluded.imprisoned,
       charge = excluded.charge`,
  ).run({ ...p, imprisoned: p.imprisoned ? 1 : 0, charge: p.charge ?? null });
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

export function getBalance(db: Db, userId: string): number {
  const row = db.prepare('SELECT balance FROM players WHERE user_id = ?').get(userId) as { balance: number } | undefined;
  return row?.balance ?? 0;
}

export function addBalance(db: Db, userId: string, delta: number): void {
  db.prepare('UPDATE players SET balance = balance + ? WHERE user_id = ?').run(delta, userId);
}
