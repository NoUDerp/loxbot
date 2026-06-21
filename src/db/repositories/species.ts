import type { Db } from '../../types.js';

export function addSpecies(db: Db, name: string): void {
  db.prepare('INSERT OR IGNORE INTO species (name) VALUES (?)').run(name);
}

export function removeSpecies(db: Db, name: string): void {
  db.prepare('DELETE FROM species WHERE name = ?').run(name);
}

export function listSpecies(db: Db): string[] {
  return db
    .prepare('SELECT name FROM species ORDER BY name')
    .all()
    .map((r) => (r as { name: string }).name);
}

export function speciesExists(db: Db, name: string): boolean {
  return (
    db.prepare('SELECT 1 FROM species WHERE name = ?').get(name) !== undefined
  );
}
