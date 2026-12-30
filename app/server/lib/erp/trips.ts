import type { Pool } from 'mysql2/promise'
import { CAR_RATE_CENTS, type Trip, tripCents, type TripInput } from '#shared/lib/trips'
import { exec, num, one, rows } from './sql'

// Database side of the page "Fahrten": business trips with the private car (shared/lib/trips.ts).

export class TripRepository {
  constructor(private readonly pool: Pool) {}

  /** The trips of a year, newest first. */
  async year(year: number): Promise<Trip[]> {
    const list = await rows<Omit<Trip, 'amountCents'>>(this.pool, `SELECT t.id, t.trip_on AS tripOn, t.customer_id AS customerId, c.name AS customerName, t.destination, t.purpose,
      t.metres, t.rate_cents AS rateCents FROM trips t LEFT JOIN customers c ON c.id = t.customer_id WHERE t.trip_on BETWEEN ? AND ? ORDER BY t.trip_on DESC, t.id DESC`, [`${year}-01-01`, `${year}-12-31`])
    return list.map(t => ({ ...t, metres: num(t.metres), rateCents: num(t.rateCents), amountCents: tripCents(num(t.metres), num(t.rateCents)) }))
  }

  async customerProblem(input: TripInput): Promise<string | null> {
    if (input.customerId === null) return null
    return await one(this.pool, 'SELECT id FROM customers WHERE id = ?', [input.customerId]) === null ? 'Unbekannter Kunde.' : null
  }

  async create(input: TripInput, userId: number | null, now: string): Promise<number> {
    return (await exec(this.pool, `INSERT INTO trips (trip_on, customer_id, destination, purpose, metres, rate_cents, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [input.tripOn, input.customerId, input.destination, input.purpose, input.metres, CAR_RATE_CENTS, userId, now, now])).insertId
  }

  /** Corrects a trip; its rate stays the one it was entered with. */
  async update(id: number, input: TripInput, now: string): Promise<boolean> {
    return (await exec(this.pool, 'UPDATE trips SET trip_on = ?, customer_id = ?, destination = ?, purpose = ?, metres = ?, updated_at = ? WHERE id = ?',
      [input.tripOn, input.customerId, input.destination, input.purpose, input.metres, now, id])).affectedRows > 0
  }

  async remove(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM trips WHERE id = ?', [id])).affectedRows > 0
  }
}
