import type { ConsumableEffectRow, Db, Mood, MoodRow } from '../../types.js';

export function getMoodRow(db: Db, userId: string): MoodRow {
  const row = db.prepare('SELECT * FROM player_mood WHERE user_id = ?').get(userId) as MoodRow | undefined;
  return row ?? { user_id: userId, happiness: 50, energy: 50, comfort: 50, sociability: 50, last_play_at: 0 };
}

export function upsertMood(db: Db, userId: string, bars: Mood): void {
  db.prepare(
    `INSERT INTO player_mood (user_id, happiness, energy, comfort, sociability)
     VALUES (@user_id, @happiness, @energy, @comfort, @sociability)
     ON CONFLICT(user_id) DO UPDATE SET
       happiness = excluded.happiness, energy = excluded.energy,
       comfort = excluded.comfort, sociability = excluded.sociability`,
  ).run({ user_id: userId, ...bars });
}

export function getLastPlayAt(db: Db, userId: string): number {
  return getMoodRow(db, userId).last_play_at;
}

export function setLastPlayAt(db: Db, userId: string, at: number): void {
  db.prepare(
    `INSERT INTO player_mood (user_id, last_play_at) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_play_at = excluded.last_play_at`,
  ).run(userId, at);
}

export function getConsumableEffect(db: Db, itemId: string): ConsumableEffectRow | undefined {
  return db.prepare('SELECT * FROM consumable_effects WHERE item_id = ?').get(itemId) as ConsumableEffectRow | undefined;
}

export function setConsumableEffect(
  db: Db,
  itemId: string,
  deltas: { d_happiness: number; d_energy: number; d_comfort: number; d_sociability: number },
): void {
  db.prepare(
    `INSERT INTO consumable_effects (item_id, d_happiness, d_energy, d_comfort, d_sociability)
     VALUES (@item_id, @d_happiness, @d_energy, @d_comfort, @d_sociability)
     ON CONFLICT(item_id) DO UPDATE SET
       d_happiness = excluded.d_happiness, d_energy = excluded.d_energy,
       d_comfort = excluded.d_comfort, d_sociability = excluded.d_sociability`,
  ).run({ item_id: itemId, ...deltas });
}
