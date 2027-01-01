import type { Pool } from 'mysql2/promise'
import type { Line } from '#shared/lib/erp'
import { NOTES } from '#shared/lib/language'
import type { TimeEntry } from '#shared/types/erp'
import type { TimeInput } from './forms'
import { InvoiceError, type InvoiceRepository } from './invoices'
import { MasterData } from './masterData'
import { exec, one, rows, transaction } from './sql'

// Time and services to bill later (module 6): hours worked or flat services per
// customer, optionally for a project or an order. Billing turns the selected entries
// into the positions of one draft invoice; until that draft is finalized it can be
// deleted, which frees the entries again.

const COLUMNS = `t.id, t.work_date AS workDate, t.customer_id AS customerId, c.name AS customerName, t.project_id AS projectId,
  t.order_id AS orderId, o.number AS orderNumber, t.catalog_item_id AS articleId, a.name AS articleName, t.description,
  TIME_FORMAT(t.start_time, '%H:%i') AS startTime, TIME_FORMAT(t.end_time, '%H:%i') AS endTime, t.quantity_milli AS quantityMilli, t.unit,
  t.unit_price_cents AS unitPriceCents, t.discount_bp AS discountBp, t.discount_reason AS discountReason, t.vat_rate AS vatRate, t.invoice_id AS invoiceId, i.number AS invoiceNumber, i.status AS invoiceStatus`
const FROM = `FROM time_entries t JOIN customers c ON c.id = t.customer_id
  LEFT JOIN sales_documents o ON o.id = t.order_id LEFT JOIN invoices i ON i.id = t.invoice_id
  LEFT JOIN catalog_items a ON a.id = t.catalog_item_id`

/**
 * One position per entry. With an article: its name as the position, the whole text as
 * description. Without: the text's first line as name, the rest as description. The day of
 * the work goes into the position's service period (from = to), which the invoice prints as
 * "Leistung am …" in its language.
 */
export function entryLine(e: Pick<TimeEntry, 'workDate' | 'description' | 'quantityMilli' | 'unit' | 'unitPriceCents' | 'vatRate'> & { articleName?: string | null, discountBp?: number, discountReason?: string | null }): Line {
  const article = e.articleName ?? null
  const [first = '', ...rest] = article === null ? e.description.split('\n') : [article, ...(e.description === '' ? [] : e.description.split('\n'))]
  const name = [...first].length > 150 ? `${[...first].slice(0, 149).join('')}…` : first
  const description = rest.join('\n').trim()
  return { name, description: description === '' ? null : [...description].slice(0, 500).join(''), quantityMilli: e.quantityMilli, unit: e.unit, unitPriceCents: e.unitPriceCents, vatRate: e.vatRate, discountBp: e.discountBp ?? 0, discountReason: e.discountReason ?? null, periodFrom: e.workDate, periodTo: e.workDate }
}

export class TimeRepository {
  constructor(private readonly pool: Pool) {}

  /** Unbilled entries first, then the billed ones of the last year. */
  async list(since: string): Promise<TimeEntry[]> {
    return rows<TimeEntry>(this.pool, `SELECT ${COLUMNS} ${FROM} WHERE t.invoice_id IS NULL OR t.work_date >= ?
      ORDER BY t.invoice_id IS NULL DESC, t.work_date DESC, t.id DESC`, [since])
  }

  async find(id: number): Promise<TimeEntry | null> {
    return one<TimeEntry>(this.pool, `SELECT ${COLUMNS} ${FROM} WHERE t.id = ?`, [id])
  }

  async add(t: TimeInput, now: string): Promise<number> {
    return (await exec(this.pool, `INSERT INTO time_entries (work_date, customer_id, project_id, order_id, catalog_item_id, description, start_time, end_time,
      quantity_milli, unit, unit_price_cents, discount_bp, discount_reason, vat_rate, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.workDate, t.customerId, t.projectId, t.orderId, t.articleId, t.description, t.startTime, t.endTime, t.quantityMilli, t.unit, t.unitPriceCents, t.discountBp, t.discountReason, t.vatRate, now, now])).insertId
  }

  /** false if the entry is billed already (then the invoice draft is the place to change it). */
  async update(id: number, t: TimeInput, now: string): Promise<boolean> {
    return (await exec(this.pool, `UPDATE time_entries SET work_date = ?, customer_id = ?, project_id = ?, order_id = ?, catalog_item_id = ?, description = ?, start_time = ?,
      end_time = ?, quantity_milli = ?, unit = ?, unit_price_cents = ?, discount_bp = ?, discount_reason = ?, vat_rate = ?, updated_at = ? WHERE id = ? AND invoice_id IS NULL`,
    [t.workDate, t.customerId, t.projectId, t.orderId, t.articleId, t.description, t.startTime, t.endTime, t.quantityMilli, t.unit, t.unitPriceCents, t.discountBp, t.discountReason, t.vatRate, now, id])).affectedRows > 0
  }

  async delete(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM time_entries WHERE id = ? AND invoice_id IS NULL', [id])).affectedRows > 0
  }

  /** One draft invoice for the selected unbilled entries of one customer; returns its id. */
  async bill(ids: number[], invoices: InvoiceRepository, now: string): Promise<number> {
    if (ids.length === 0) throw new InvoiceError('Bitte wähle mindestens einen Eintrag.')
    if (ids.length > 100) throw new InvoiceError('Höchstens 100 Einträge auf einmal (eine Rechnung hat höchstens 100 Positionen).')
    return transaction(this.pool, async (db) => {
      const entries = await rows<TimeEntry>(db, `SELECT ${COLUMNS} ${FROM} WHERE t.id IN (?) ORDER BY t.work_date, t.id FOR UPDATE`, [ids])
      if (entries.length !== new Set(ids).size) throw new InvoiceError('Einige Einträge existieren nicht mehr.')
      if (entries.some(e => e.invoiceId !== null)) throw new InvoiceError('Einige Einträge sind bereits abgerechnet.')
      const customers = new Set(entries.map(e => e.customerId))
      if (customers.size > 1) throw new InvoiceError('Bitte nur Einträge eines Kunden zusammen abrechnen.')
      const projects = new Set(entries.map(e => e.projectId))
      const first = entries[0]!.workDate
      const last = entries.at(-1)!.workDate
      const orders = [...new Set(entries.map(e => e.orderNumber).filter(n => n !== null))]
      const master = new MasterData(db)
      const language = (await master.customer(entries[0]!.customerId))?.language ?? 'de'
      const note = [
        first === last ? null : NOTES.servicePeriod(language, first, last),
        orders.length > 0 ? NOTES.forOrders(language, orders) : null,
      ].filter(v => v !== null).join('\n') || null
      const invoiceId = await invoices.createDraft({
        customerId: entries[0]!.customerId, projectId: projects.size === 1 ? entries[0]!.projectId : null, deliveryDate: last,
        ...await master.conditionsFor(entries[0]!.customerId), note, lines: entries.map(e => entryLine(e)), source: { type: 'time', id: entries[0]!.id },
      }, now, db)
      await exec(db, 'UPDATE time_entries SET invoice_id = ?, updated_at = ? WHERE id IN (?)', [invoiceId, now, ids])
      return invoiceId
    })
  }

  /**
   * The monthly run (monthlyBilling.ts): every customer's open entries up to the month's last
   * day become one draft (several if over 100 entries, an invoice's limit). Recorded in
   * time_billing_runs once all drafts exist; otherwise the next run tries the rest again,
   * and entries billed already are not billed twice (they carry their invoice).
   */
  async billMonth(month: string, monthEnd: string, invoices: InvoiceRepository, now: string): Promise<{ drafts: number, errors: string[] } | null> {
    const done = await one<{ month: string }>(this.pool, 'SELECT month FROM time_billing_runs WHERE month >= ? LIMIT 1', [month])
    if (done !== null) return null
    const open = await rows<{ id: number, customerId: number }>(this.pool, `SELECT id, customer_id AS customerId FROM time_entries
      WHERE invoice_id IS NULL AND work_date <= ? ORDER BY customer_id, work_date, id`, [monthEnd])
    const byCustomer = new Map<number, number[]>()
    for (const e of open) byCustomer.set(e.customerId, [...byCustomer.get(e.customerId) ?? [], e.id])
    let drafts = 0
    const errors: string[] = []
    for (const [customerId, ids] of byCustomer) {
      for (let i = 0; i < ids.length; i += 100) {
        try {
          await this.bill(ids.slice(i, i + 100), invoices, now)
          drafts++
        }
        catch (e) {
          errors.push(`Kunde ${customerId}: ${(e as Error).message}`)
        }
      }
    }
    if (errors.length === 0) await exec(this.pool, 'INSERT INTO time_billing_runs (month, drafts, ran_at) VALUES (?, ?, ?)', [month, drafts, now])
    return { drafts, errors }
  }

  /** Issued orders, to file entries under them. */
  async orders(): Promise<{ id: number, name: string, customerId: number }[]> {
    return rows(this.pool, `SELECT id, number AS name, customer_id AS customerId FROM sales_documents WHERE kind = 'order' AND status <> 'draft' ORDER BY issue_date DESC, id DESC`)
  }
}
