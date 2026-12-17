import type { Db } from '../../types.js';

/** A seat booked ahead on a starport's next shuttle: one per player. */
export interface ShuttleBookingRow {
  user_id: string;
  route_id: string;
  booked_at: number;
}

export function getBooking(db: Db, userId: string): ShuttleBookingRow | undefined {
  return db.prepare('SELECT * FROM shuttle_bookings WHERE user_id = ?').get(userId) as ShuttleBookingRow | undefined;
}

/** Book (replacing any booking the player had, at any starport). */
export function setBooking(db: Db, userId: string, routeId: string, now: number): void {
  db.prepare(
    `INSERT INTO shuttle_bookings (user_id, route_id, booked_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET route_id = excluded.route_id, booked_at = excluded.booked_at`,
  ).run(userId, routeId, now);
}

export function deleteBooking(db: Db, userId: string): void {
  db.prepare('DELETE FROM shuttle_bookings WHERE user_id = ?').run(userId);
}

export function listBookings(db: Db, routeId: string): string[] {
  return (db.prepare('SELECT user_id FROM shuttle_bookings WHERE route_id = ? ORDER BY booked_at').all(routeId) as { user_id: string }[])
    .map((r) => r.user_id);
}

export function clearBookings(db: Db, routeId: string): void {
  db.prepare('DELETE FROM shuttle_bookings WHERE route_id = ?').run(routeId);
}
