/**
 * What things weigh and what a character can carry (2026-12-21): one limit for the whole pack, in place of a limit
 * per item. Grams throughout, as whole numbers, so sums are exact. A total is added up from what is held each time,
 * never stored, so it can't drift.
 */
import { getCarryLimitKg } from '../db/repositories/config.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getMoodRow } from '../db/repositories/mood.js';
import type { Db, Holder } from '../types.js';

/** What one of an item weighs: nothing for a ship, or for an item type a GM has since deleted. */
export function unitWeight(db: Db, itemId: string): number {
  const def = getItemDef(db, itemId);
  return !def || def.kind === 'ship' ? 0 : def.weight_g;
}

/** Everything a holder has, a pack, a hold or a patch of ground. */
export function weightOf(db: Db, holder: Holder): number {
  const row = db.prepare(
    `SELECT COALESCE(SUM(held.qty * d.weight_g), 0) AS grams
     FROM (SELECT item_id, quantity AS qty FROM inventory_stacks WHERE holder_type = @type AND holder_id = @id
           UNION ALL SELECT item_id, 1 FROM item_instances WHERE holder_type = @type AND holder_id = @id) held
     JOIN item_defs d ON d.id = held.item_id AND d.kind <> 'ship'`,
  ).get({ type: holder.type, id: holder.id }) as { grams: number };
  return row.grams;
}

const packWeight = (db: Db, userId: string) => weightOf(db, { type: 'player', id: userId });

/** The most a character can carry now: it moves with their Energy. */
export function carryLimit(db: Db, userId: string): number {
  const { base, perEnergy } = getCarryLimitKg(db);
  return Math.round((base + perEnergy * getMoodRow(db, userId).energy) * 1000);
}

/** How many of `want` there's room for, at `unit` grams each. */
export function fitting(room: number, unit: number, want: number): number {
  return unit === 0 ? want : Math.max(0, Math.min(want, Math.floor(room / unit)));
}

/** How many of `want` more of an item a character can take. */
export function howManyFit(db: Db, userId: string, itemId: string, want: number): number {
  return fitting(carryLimit(db, userId) - packWeight(db, userId), unitWeight(db, itemId), want);
}

/** Kilograms as a GM gives them, to 0.01 kg, as whole grams. */
export const toGrams = (kilograms: number): number => Math.round(kilograms * 100) * 10;

const inKg = (grams: number): string => (grams / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 });
/** "12 kg", "0.05 kg", "1,240 kg". */
export const kg = (grams: number): string => `${inKg(grams)} kg`;
/** "212 of 300 kg". */
export const kgOf = (used: number, limit: number): string => `${inKg(used)} of ${kg(limit)}`;

/** Said to the player alone: it gives away how much they carry. */
export const tooHeavy = (adds: number, room: number): string => `That's ${kg(adds)}, and you have room for ${kg(Math.max(0, room))}.`;

/** The usual refusal, for the one who takes it. */
export const refuseTooHeavy = (_userId: string, adds: number, room: number): { ok: false; reason: string } => ({ ok: false, reason: tooHeavy(adds, room) });

class TooHeavy extends Error {
  constructor(readonly userId: string, readonly adds: number, readonly room: number) { super('too heavy'); }
}

/**
 * Run a hand-over, and undo all of it if it leaves any of `userIds` over their limit and heavier than they were
 * (someone already over it may still swap for something lighter). It must go around the whole operation, payment and
 * all, and anything that isn't the hand-over itself (a post, coming to know someone) waits for its answer.
 */
export function ifCarried<T extends { ok: boolean }>(
  db: Db,
  userIds: string[],
  act: () => T,
  refuse: (userId: string, adds: number, room: number) => T,
): T {
  try {
    return db.transaction(() => {
      const before = userIds.map((u) => packWeight(db, u));
      const result = act();
      if (!result.ok) return result;
      userIds.forEach((u, i) => {
        const after = packWeight(db, u);
        const limit = carryLimit(db, u);
        if (after > limit && after > before[i]) throw new TooHeavy(u, after - before[i], limit - before[i]);
      });
      return result;
    })();
  } catch (error) {
    if (error instanceof TooHeavy) return refuse(error.userId, error.adds, error.room);
    throw error;
  }
}
