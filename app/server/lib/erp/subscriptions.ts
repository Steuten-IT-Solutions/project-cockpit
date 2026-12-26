import type { Pool } from 'mysql2/promise'
import { addMonths, discountReasonOf, type Line, period } from '#shared/lib/erp'
import { type ContractState, contractState, pickContract, renews } from '#shared/lib/maintenance'
import type { Subscription } from '#shared/types/erp'
import type { SubscriptionInput } from './forms'
import type { InvoiceRepository } from './invoices'
import { MasterData } from './masterData'
import { exec, LINE_COLUMNS, one, rows, type Sql, transaction } from './sql'

// Recurring invoices (module 4), e.g. a monthly maintenance contract. When next_date is
// reached, a draft invoice for the period starting then is created and next_date moves
// on by the interval. The draft is checked and finalized by hand, so nothing goes out
// unseen. The background jobs do this every 15 minutes; the page has a button too.

/** At most this many periods are caught up in one go (e.g. after a long pause). */
const MAX_CATCH_UP = 12

const COLUMNS = `s.id, s.customer_id AS customerId, c.name AS customerName, s.project_id AS projectId, s.name, s.interval_months AS intervalMonths,
  s.next_date AS nextDate, s.end_date AS endDate, s.note, s.active, s.maintenance, s.renews, s.free`

/** TINYINT comes back as 0/1; the API answers true/false. */
function flags<T extends { active: unknown, maintenance: unknown, renews: unknown, free: unknown }>(s: T): T & { active: boolean, maintenance: boolean, renews: boolean, free: boolean } {
  return { ...s, active: Boolean(s.active), maintenance: Boolean(s.maintenance), renews: Boolean(s.renews), free: Boolean(s.free) }
}

export class SubscriptionRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<Subscription[]> {
    const list = await rows<Subscription>(this.pool, `SELECT ${COLUMNS} FROM subscriptions s JOIN customers c ON c.id = s.customer_id ORDER BY s.active DESC, s.next_date, s.id`)
    return Promise.all(list.map(async s => ({ ...flags(s), lines: await this.lines(s.id) })))
  }

  async find(id: number, db: Sql = this.pool): Promise<Subscription | null> {
    const s = await one<Subscription>(db, `SELECT ${COLUMNS} FROM subscriptions s JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`, [id])
    return s === null ? null : { ...flags(s), lines: await this.lines(id, db) }
  }

  private lines(id: number, db: Sql = this.pool): Promise<Line[]> {
    return rows<Line>(db, `SELECT ${LINE_COLUMNS} FROM subscription_lines WHERE subscription_id = ? ORDER BY position, id`, [id])
  }

  /** outer: a transaction already running (accepting an app order); otherwise save opens its own. */
  async save(id: number | null, s: SubscriptionInput, lines: Line[], now: string, outer?: Sql): Promise<number> {
    const write = async (db: Sql) => {
      let target = id
      const values = [s.customerId, s.projectId, s.name, s.intervalMonths, s.nextDate, s.endDate, s.note, s.active ? 1 : 0, s.maintenance ? 1 : 0, s.renews ? 1 : 0, s.free ? 1 : 0, now]
      if (target === null) {
        target = (await exec(db, `INSERT INTO subscriptions (customer_id, project_id, name, interval_months, next_date, end_date, note, active, maintenance, renews, free, updated_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, now])).insertId
      }
      else {
        await exec(db, `UPDATE subscriptions SET customer_id = ?, project_id = ?, name = ?, interval_months = ?, next_date = ?, end_date = ?, note = ?, active = ?, maintenance = ?, renews = ?, free = ?, updated_at = ?
          WHERE id = ?`, [...values, target])
        await exec(db, 'DELETE FROM subscription_lines WHERE subscription_id = ?', [target])
      }
      for (const [i, l] of lines.entries()) {
        await exec(db, `INSERT INTO subscription_lines (subscription_id, position, name, description, quantity_milli, unit, unit_price_cents, vat_rate, discount_bp, discount_reason)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [target, i + 1, l.name, l.description, l.quantityMilli, l.unit, l.unitPriceCents, l.vatRate, l.discountBp,
          discountReasonOf(l.discountReason, l.discountBp)])
      }
      return target
    }
    return outer === undefined ? transaction(this.pool, write) : write(outer)
  }

  async delete(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM subscriptions WHERE id = ?', [id])).affectedRows > 0
  }

  /**
   * The maintenance contracts per company app repository (owner/name, as in projects and
   * in the status reports). Several contracts of one app: the one reaching furthest.
   */
  async contracts(db: Sql = this.pool): Promise<Map<string, ContractState>> {
    const found = await rows<{ id: number, repo: string }>(db, `SELECT s.id, p.full_name AS repo FROM subscriptions s
      JOIN projects p ON p.id = s.project_id WHERE s.maintenance = 1 ORDER BY s.id`)
    const byRepo = new Map<string, { repo: string, states: ContractState[] }>()
    for (const { id, repo } of found) {
      const s = await this.find(id, db)
      if (s === null) continue
      const key = repo.toLowerCase()
      const entry = byRepo.get(key) ?? { repo, states: [] }
      entry.states.push(contractState(s))
      byRepo.set(key, entry)
    }
    const out = new Map<string, ContractState>()
    for (const { repo, states } of byRepo.values()) out.set(repo, pickContract(states)!)
    return out
  }

  /** The contract of one company app (owner/name, any case), or null if it has none. */
  async contractOf(repo: string): Promise<ContractState | null> {
    for (const [name, state] of await this.contracts()) {
      if (name.toLowerCase() === repo.toLowerCase()) return state
    }
    return null
  }

  /**
   * Creates the draft for the next period and moves next_date on. Returns the new
   * invoice id, or null if the subscription is not active or has ended.
   */
  async bill(id: number, invoices: InvoiceRepository, now: string): Promise<number | null> {
    return transaction(this.pool, async (db) => {
      const locked = await one<{ id: number }>(db, 'SELECT id FROM subscriptions WHERE id = ? FOR UPDATE', [id])
      const s = locked === null ? null : await this.find(id, db)
      if (s === null || !renews(s)) return null
      const range = period(s.nextDate, s.intervalMonths)
      // The period goes on every line (printed below its name and in the e-invoice per
      // position), so lines added to the draft by hand can have periods of their own.
      // deliveryDate stays stored for the lists; the document leaves it out (InvoicePdf).
      const invoiceId = await invoices.createDraft({
        // Payment period and Skonto from the customer's payment term.
        customerId: s.customerId, projectId: s.projectId, deliveryDate: range.to, ...await new MasterData(db).conditionsFor(s.customerId),
        note: s.note === null || s.note === '' ? null : s.note,
        lines: s.lines.map(l => ({ ...l, periodFrom: range.from, periodTo: range.to })), source: { type: 'subscription', id },
      }, now, db)
      const next = addMonths(s.nextDate, s.intervalMonths)
      const ended = s.endDate !== null && next > s.endDate
      await exec(db, 'UPDATE subscriptions SET next_date = ?, active = ?, updated_at = ? WHERE id = ?', [next, ended ? 0 : 1, now, id])
      return invoiceId
    })
  }

  /** Drafts for every subscription whose date has come; returns how many were created. */
  async runDue(invoices: InvoiceRepository, today: string, now: string): Promise<number> {
    let created = 0
    for (let round = 0; round < MAX_CATCH_UP; round++) {
      const due = await rows<{ id: number }>(this.pool, `SELECT id FROM subscriptions WHERE active = 1 AND renews = 1 AND free = 0 AND next_date <= ?
        AND (end_date IS NULL OR next_date <= end_date)`, [today])
      if (due.length === 0) break
      for (const { id } of due) {
        if (await this.bill(id, invoices, now) !== null) created++
      }
    }
    return created
  }
}
