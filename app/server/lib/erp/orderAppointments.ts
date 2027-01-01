import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { exec, rows, type Sql } from './sql'

// The appointments of "Mein Kalender" that belong to an order (migration 0080). The customer
// confirms one order; follow-up appointments for the same work are linked to it. One of them is
// named in the order itself (signatures.appointment_*), that is the one the customer reads.

/** The appointment an order is for, from the user's own calendar. */
export interface Appointment { eventId: string, seriesId: string | null, userId: number, start: string, allDay: boolean }

export interface AppointmentLink { signatureId: number, userId: number | null, eventKey: string, eventId: string | null, start: string, allDay: boolean }

/** Like the links between appointments and customers (server/lib/calendar/customers.ts). */
export const eventKey = (eventId: string): string => createHash('sha256').update(eventId).digest('hex')

const COLUMNS = 'a.signature_id AS signatureId, a.user_id AS userId, a.event_key AS eventKey, a.event_id AS eventId, a.start_at AS start, a.all_day AS allDay'
const clean = (list: AppointmentLink[]): AppointmentLink[] => list.map(l => ({ ...l, allDay: Number(l.allDay) === 1 }))

export async function linkAppointment(db: Sql, signatureId: number, a: Appointment, now: string): Promise<void> {
  await exec(db, `INSERT INTO signature_appointments (signature_id, user_id, event_key, event_id, series_key, start_at, all_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), event_id = VALUES(event_id), series_key = VALUES(series_key), start_at = VALUES(start_at), all_day = VALUES(all_day)`,
  [signatureId, a.userId, eventKey(a.eventId), a.eventId, a.seriesId === null ? null : eventKey(a.seriesId), a.start, a.allDay ? 1 : 0, now])
}

export class OrderAppointments {
  constructor(private readonly pool: Pool) {}

  /** All appointments of an order, in the order of their time. */
  async ofOrder(signatureId: number): Promise<AppointmentLink[]> {
    return clean(await rows<AppointmentLink>(this.pool, `SELECT ${COLUMNS} FROM signature_appointments a WHERE a.signature_id = ? ORDER BY a.start_at, a.id`, [signatureId]))
  }

  /** The links of one appointment of a user; with a series id the ones of all its appointments. */
  async ofEvent(userId: number, eventId: string, seriesId: string | null = null): Promise<AppointmentLink[]> {
    const series = seriesId === null ? '' : ' OR a.series_key = ?'
    return clean(await rows<AppointmentLink>(this.pool, `SELECT ${COLUMNS} FROM signature_appointments a WHERE (a.user_id = ? OR a.user_id IS NULL) AND (a.event_key = ?${series}) ORDER BY a.signature_id, a.id`,
      [userId, eventKey(eventId), ...(seriesId === null ? [] : [eventKey(seriesId)])]))
  }

  async unlink(links: Pick<AppointmentLink, 'signatureId' | 'eventKey'>[]): Promise<void> {
    for (const l of links) await exec(this.pool, 'DELETE FROM signature_appointments WHERE signature_id = ? AND event_key = ?', [l.signatureId, l.eventKey])
  }
}

/**
 * What taking appointments away from an order means for it.
 *   none      nothing to say: withdrawn, or confirmed and other appointments remain
 *   discard   nobody confirmed and no appointment is left: the order and its link go too
 *   contract  confirmed and no appointment is left: the contract goes on, the user must settle it
 *   rename    not confirmed, and the order names an appointment that goes: it has to name another one
 * @param left number of other appointments that still exist
 * @param namedGoes the appointment the order names is among those taken away
 */
export type RemovalEffect = 'none' | 'discard' | 'contract' | 'rename'
export function removalEffect(order: { signedAt: string | null, withdrawnAt: string | null }, left: number, namedGoes: boolean): RemovalEffect {
  if (order.withdrawnAt !== null) return 'none'
  if (order.signedAt !== null) return left === 0 ? 'contract' : 'none'
  if (left === 0) return 'discard'
  return namedGoes ? 'rename' : 'none'
}
