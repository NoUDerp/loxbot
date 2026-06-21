import type { Db, WeatherConditionRow } from '../../types.js';

export function upsertCondition(db: Db, row: WeatherConditionRow): void {
  db.prepare(
    `INSERT INTO weather_conditions
       (name, emoji, travel_multiplier, blocks_travel, combat_modifier, loot_modifier, discovery_modifier, description)
     VALUES (@name, @emoji, @travel_multiplier, @blocks_travel, @combat_modifier, @loot_modifier, @discovery_modifier, @description)
     ON CONFLICT(name) DO UPDATE SET
       emoji = excluded.emoji,
       travel_multiplier = excluded.travel_multiplier,
       blocks_travel = excluded.blocks_travel,
       combat_modifier = excluded.combat_modifier,
       loot_modifier = excluded.loot_modifier,
       discovery_modifier = excluded.discovery_modifier,
       description = excluded.description`,
  ).run(row);
}

export function getCondition(db: Db, name: string): WeatherConditionRow | undefined {
  return db.prepare('SELECT * FROM weather_conditions WHERE name = ?').get(name) as
    | WeatherConditionRow
    | undefined;
}

export function listConditions(db: Db): WeatherConditionRow[] {
  return db.prepare('SELECT * FROM weather_conditions ORDER BY name').all() as WeatherConditionRow[];
}

export function removeCondition(db: Db, name: string): void {
  db.prepare('DELETE FROM weather_conditions WHERE name = ?').run(name);
}
