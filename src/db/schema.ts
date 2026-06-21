import type { Db } from '../types.js';

const SCHEMA = `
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
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS routes (
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  state TEXT NOT NULL,
  duration_override INTEGER,
  PRIMARY KEY (a_id, b_id)
);
CREATE TABLE IF NOT EXISTS players (
  user_id TEXT PRIMARY KEY,
  character_name TEXT NOT NULL,
  species TEXT NOT NULL,
  current_location_id TEXT,
  state TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transits (
  user_id TEXT PRIMARY KEY,
  from_id TEXT,
  to_id TEXT NOT NULL,
  method TEXT NOT NULL,
  depart_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL
);
`;

/** Create all tables if they do not exist. Safe to call repeatedly. */
export function applySchema(db: Db): void {
  db.exec(SCHEMA);
}
