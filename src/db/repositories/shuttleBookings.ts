import type { Db } from '../../types.js';

/** A seat booked ahead on a starport's next shuttle: one per player. */
export interface ShuttleBookingRow {
  user_id: string;
  route_id: string;
  /** The starport the player was told it flies to; null on a booking older than the column. */
  dest_location_id: string | null;
  booked_at: number;
}

export function getBooking(db: Db, userId: string): ShuttleBookingRow | undefined {
  return db.prepare('SELECT * FROM shuttle_bookings WHERE user_id = ?').get(userId) as ShuttleBookingRow | undefined;
}

/** Book a seat to `destId` (replacing any booking the player had, at any starport). */
export function setBooking(db: Db, userId: string, routeId: string, destId: string, now: number): void {
  db.prepare(
    `INSERT INTO shuttle_bookings (user_id, route_id, dest_location_id, booked_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET route_id = excluded.route_id, dest_location_id = excluded.dest_location_id, booked_at = excluded.booked_at`,
  ).run(userId, routeId, destId, now);
}

export function deleteBooking(db: Db, userId: string): void {
  db.prepare('DELETE FROM shuttle_bookings WHERE user_id = ?').run(userId);
}

export function listBookings(db: Db, routeId: string): ShuttleBookingRow[] {
  return db.prepare('SELECT * FROM shuttle_bookings WHERE route_id = ? ORDER BY booked_at').all(routeId) as ShuttleBookingRow[];
}

export function clearBookings(db: Db, routeId: string): void {
  db.prepare('DELETE FROM shuttle_bookings WHERE route_id = ?').run(routeId);
}
