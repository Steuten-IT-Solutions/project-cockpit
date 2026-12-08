import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import type { CalendarCustomer } from '#shared/types/calendar'
import { exec, one, rows } from '../erp/sql'

// "Mein Kalender": which customer an appointment is for. The appointments themselves live in
// Microsoft 365; the cockpit keeps only the link (table calendar_event_customers, migration
// 0046), by the appointment's Graph id. For an appointment of a series the link is stored on
// the series itself, so every appointment of the series shows the same customer.
// Each user only ever reads and writes their own links (every query filters by user_id).

/** Graph's ids are up to a few hundred characters; the unique key uses their SHA-256. */
const eventKey = (eventId: string) => createHash('sha256').update(eventId).digest('hex')

/** The id the link is stored under: the series for an appointment of a series, else the appointment. */
export function linkId(eventId: string, seriesId: string | null | undefined): string {
  return seriesId || eventId
}

/** The customer of an appointment: a link of the appointment itself first, then the one of its series. */
export function customerOf(links: Map<string, CalendarCustomer>, eventId: string, seriesId: string | null | undefined): CalendarCustomer | null {
  return links.get(eventId) ?? (seriesId ? links.get(seriesId) : undefined) ?? null
}

/** A customer id from a request body: undefined = not sent (leave as it is), null = remove the link. */
export function parseCustomerId(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '' || value === 0) return null
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : Number.NaN
}

export class CalendarCustomers {
  constructor(private readonly pool: Pool) {}

  /**
   * The links of a user for the given appointment and series ids (the ones of a week or one
   * card), with the customer's current name.
   */
  async forEvents(userId: number, ids: string[]): Promise<Map<string, CalendarCustomer>> {
    const unique = [...new Set(ids.filter(id => id !== ''))]
    if (unique.length === 0) return new Map()
    const list = await rows<{ eventId: string, id: number, name: string }>(this.pool,
      `SELECT l.event_id AS eventId, c.id, c.name FROM calendar_event_customers l JOIN customers c ON c.id = l.customer_id
       WHERE l.user_id = ? AND l.event_key IN (${unique.map(() => '?').join(', ')})`, [userId, ...unique.map(eventKey)])
    return new Map(list.map(l => [l.eventId, { id: l.id, name: l.name }]))
  }

  /** The appointments and series a user linked to a customer, newest links first (at most `limit`). */
  async forCustomer(userId: number, customerId: number, limit = 100): Promise<string[]> {
    const list = await rows<{ eventId: string }>(this.pool,
      'SELECT event_id AS eventId FROM calendar_event_customers WHERE user_id = ? AND customer_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?', [userId, customerId, limit])
    return list.map(l => l.eventId)
  }

  /** Customers that can be chosen: the active ones, by name. */
  async choices(): Promise<CalendarCustomer[]> {
    const list = await rows<{ id: number, name: string, street: string, postcode: string, city: string }>(this.pool,
      'SELECT id, name, street, postcode, city FROM customers WHERE archived_at IS NULL ORDER BY name, id')
    return list.map(c => ({ id: c.id, name: c.name, address: [c.street.trim(), `${c.postcode} ${c.city}`.trim()].filter(p => p !== '').join(', ') }))
  }

  /** The customer for a new link, or null if it does not exist or is archived. */
  async active(customerId: number): Promise<CalendarCustomer | null> {
    return await one<CalendarCustomer>(this.pool, 'SELECT id, name FROM customers WHERE id = ? AND archived_at IS NULL', [customerId])
  }

  /** Links an appointment (or series) to a customer, replacing an earlier link; null removes it. */
  async set(userId: number, eventId: string, customerId: number | null, now: string): Promise<void> {
    if (customerId === null) {
      await this.remove(userId, eventId)
      return
    }
    await exec(this.pool, `INSERT INTO calendar_event_customers (user_id, event_key, event_id, customer_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), updated_at = VALUES(updated_at)`,
    [userId, eventKey(eventId), eventId, customerId, now, now])
  }

  async remove(userId: number, eventId: string): Promise<void> {
    await exec(this.pool, 'DELETE FROM calendar_event_customers WHERE user_id = ? AND event_key = ?', [userId, eventKey(eventId)])
  }
}
