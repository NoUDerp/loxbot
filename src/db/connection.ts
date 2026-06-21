import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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

let instance: Db | undefined;

/** Initialize the process-wide database. Call once at startup. */
export function initDb(path: string): Db {
  instance = openDb(path);
  return instance;
}

/** Get the initialized database, or throw if init was skipped. */
export function getDb(): Db {
  if (!instance) throw new Error('Database not initialized. Call initDb() first.');
  return instance;
}
