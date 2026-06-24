import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../types.js';
import { applySchema } from './schema.js';

/** Open (creating parent dirs as needed), enable WAL, and apply the schema. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  applySchema(db);
  return db;
}

// One database file per Discord guild, kept under a base directory.
let baseDir = 'data';
const pool = new Map<string, Db>();

/** Set the directory that holds the per-guild database files. Call once at startup. */
export function initDb(dir: string): void {
  baseDir = dir;
  mkdirSync(dir, { recursive: true });
}

/** Filesystem path of a guild's database file. */
export function guildDbPath(guildId: string): string {
  return join(baseDir, `guild-${guildId}.db`);
}

/** Get (opening + caching on first use) the database for a specific guild. */
export function getDb(guildId: string): Db {
  let db = pool.get(guildId);
  if (!db) {
    db = openDb(guildDbPath(guildId));
    pool.set(guildId, db);
  }
  return db;
}

/**
 * One-time upgrade for installs that predate per-guild databases: if a legacy
 * single-world file (`<dir>/world.db`) exists and the guild has no database yet,
 * adopt it as that guild's database (including its WAL/SHM sidecars). Safe to
 * call before the guild's getDb(); a no-op once migrated.
 */
export function migrateLegacyDb(guildId: string): void {
  const legacy = join(baseDir, 'world.db');
  const target = guildDbPath(guildId);
  if (!existsSync(legacy) || existsSync(target)) return;
  renameSync(legacy, target);
  for (const ext of ['-wal', '-shm']) {
    if (existsSync(legacy + ext)) renameSync(legacy + ext, target + ext);
  }
  console.log(`Migrated legacy ${legacy} -> ${target}.`);
}
