import type { Pool } from 'mysql2/promise'
import { computeEuer, type EuerEntry, type EuerEntryInput, type EuerInvoice, type EuerLine, type EuerResult, HOME_OFFICE_LIMIT, isEuerLine, vatExpenseYear } from '#shared/lib/euer'
import { euro } from '#shared/lib/erp'
import { tripTotals } from '#shared/lib/trips'
import { yearDepreciation } from './assets'
import { exec, num, one, rows, transaction } from './sql'
import { TripRepository } from './trips'

// Database side of the page "Jahresabschluss": collects what happened in a year and lets
// shared/lib/euer.ts sort it into the lines of the Anlage EÜR.

/** A paid invoice nobody has said yet which account paid it. */
export interface UnknownAccount { id: number, supplierName: string, number: string, description: string | null, kind: string, paidOn: string, paidCents: number }

export interface EuerYear {
  year: number
  /** Only computed for a small business (§ 19 UStG); null otherwise. */
  result: EuerResult | null
  unknownAccounts: UnknownAccount[]
  /** German hints on what is missing or worth a look. */
  hints: string[]
}

const day = (v: unknown) => String(v).slice(0, 10)
const PAID = `SELECT i.id, s.name AS supplierName, i.number, i.description, i.kind, i.category, i.euer_line AS euerLine, i.paid_on AS paidOn,
  COALESCE(i.paid_cents, i.gross_cents) AS paidCents, i.paid_from AS paidFrom FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE i.status = 'paid'`

export class EuerRepository {
  constructor(private readonly pool: Pool) {}

  async entries(year: number): Promise<EuerEntry[]> {
    const list = await rows<{ id: number, year: unknown, line: string, label: string, amount: unknown }>(this.pool,
      'SELECT id, year, euer_line AS line, label, amount_cents AS amount FROM euer_entries WHERE year = ? ORDER BY id', [year])
    return list.filter(r => isEuerLine(r.line)).map(r => ({ id: num(r.id), year: num(r.year), line: r.line as EuerLine, label: r.label, amountCents: num(r.amount) }))
  }

  async addEntry(input: EuerEntryInput, userId: number | null, now: string): Promise<number> {
    return (await exec(this.pool, 'INSERT INTO euer_entries (year, euer_line, label, amount_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [input.year, input.line, input.label, input.amountCents, userId, now])).insertId
  }

  async removeEntry(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM euer_entries WHERE id = ?', [id])).affectedRows > 0
  }

  /** Moves an invoice to another line of the form; null goes back to the line of its category. */
  async setLine(id: number, line: EuerLine | null, now: string): Promise<boolean> {
    return (await exec(this.pool, `UPDATE incoming_invoices SET euer_line = ?, updated_at = ? WHERE id = ? AND status <> 'discarded'`, [line, now, id])).affectedRows > 0
  }

  /**
   * Says for several paid invoices at once which account paid them. Only fills in what is missing:
   * an account chosen before (or known from a bank booking) is never overwritten. updated_at stays,
   * because lastPaidFrom() reads the latest choice from it and old invoices should not change that.
   * Returns how many were filled in.
   */
  async setPaidFrom(ids: number[], paidFrom: 'business' | 'private'): Promise<number> {
    if (ids.length === 0) return 0
    return transaction(this.pool, async db => (await exec(db,
      `UPDATE incoming_invoices SET paid_from = ? WHERE id IN (?) AND status = 'paid' AND paid_from IS NULL`, [paidFrom, ids])).affectedRows)
  }

  async year(year: number, smallBusiness: boolean): Promise<EuerYear> {
    const from = `${year}-01-01`
    const to = `${year}-12-31`
    const [paid, received, vat, depreciation, entries, pending, boundary, firstDays, trips] = await Promise.all([
      rows<Omit<EuerInvoice, 'capitalizedCents'>>(this.pool, `${PAID} AND i.paid_on BETWEEN ? AND ? ORDER BY i.paid_on, i.id`, [from, to]),
      one<{ s: unknown }>(this.pool, 'SELECT SUM(amount_cents) AS s FROM invoice_payments WHERE paid_on BETWEEN ? AND ?', [from, to]),
      // Up to 10 January of the next year: December's tax paid by then still counts (vatExpenseYear).
      rows<{ period: string, paidOn: string, amountCents: unknown, paidFrom: string }>(this.pool, `SELECT period, paid_on AS paidOn, amount_cents AS amountCents,
        paid_from AS paidFrom FROM vat_payments WHERE paid_on BETWEEN ? AND ? ORDER BY paid_on, id`, [from, `${year + 1}-01-10`]),
      yearDepreciation(this.pool, year),
      this.entries(year),
      one<{ n: unknown }>(this.pool, `SELECT COUNT(*) AS n FROM incoming_invoices WHERE status = 'open' AND currency <> 'EUR' AND gross_cents = 0 AND issue_date <= ?`, [to]),
      one<{ n: unknown }>(this.pool, `SELECT COUNT(*) AS n FROM incoming_invoices WHERE status = 'paid' AND paid_on BETWEEN ? AND ? AND issue_date <= ?`, [`${year + 1}-01-01`, `${year + 1}-01-10`, to]),
      one<{ n: unknown }>(this.pool, `SELECT COUNT(*) AS n FROM incoming_invoices WHERE status = 'paid' AND paid_on BETWEEN ? AND ? AND issue_date < ?`, [from, `${year}-01-10`, from]),
      new TripRepository(this.pool).year(year),
    ])
    const capitalized = new Map(depreciation.capitalized.map(c => [c.incomingInvoiceId, c.cents]))
    const invoices: EuerInvoice[] = paid.map(i => ({ ...i, id: num(i.id), paidOn: day(i.paidOn), paidCents: num(i.paidCents), capitalizedCents: capitalized.get(num(i.id)) ?? 0 }))
    const vatPayments = vat.map(p => ({ period: String(p.period), paidOn: day(p.paidOn), amountCents: num(p.amountCents), paidFrom: p.paidFrom === 'private' ? 'private' as const : 'business' as const }))
    const unknownAccounts = invoices.filter(i => i.paidFrom === null && i.paidCents !== 0)
      .map(i => ({ id: i.id, supplierName: i.supplierName, number: i.number, description: i.description, kind: i.kind, paidOn: i.paidOn, paidCents: i.paidCents }))

    const hints: string[] = [...depreciation.warnings]
    if (!smallBusiness) {
      hints.unshift('Die EÜR rechnet hier nur für Kleinunternehmer (§ 19 UStG). In den Einstellungen ist die Regelbesteuerung gewählt; dafür müssten Einnahmen, Umsatzsteuer und Vorsteuer getrennt werden.')
      return { year, result: null, unknownAccounts, hints }
    }
    const result = computeEuer({
      year, receivedCents: num(received?.s), invoices, vatPayments, depreciation: depreciation.totals, entries, trips: tripTotals(trips),
      contributedCents: depreciation.assets.filter(a => a.asset.origin === 'contribution' && a.asset.acquiredOn.startsWith(`${year}-`)).reduce((s, a) => s + a.asset.costCents, 0),
      withdrawnCents: depreciation.assets.filter(a => a.asset.disposalKind === 'withdrawn').reduce((s, a) => s + a.year.proceedsCents, 0),
    })
    if (num(pending?.n) > 0) hints.push(`${num(pending?.n) === 1 ? 'Eine offene Rechnung oder Gutschrift' : `${num(pending?.n)} offene Rechnungen oder Gutschriften`} in Fremdwährung ohne Euro-Betrag zählen hier noch nicht mit.`)
    const lateVat = vatPayments.filter(p => p.period === `${year}-12` && vatExpenseYear(p) === year && p.paidOn > to)
    if (lateVat.length > 0) hints.push(`Die Umsatzsteuer für Dezember zählt als Ausgabe ${year}, weil du sie bis zum 10. Januar gezahlt hast (§ 11 Abs. 2 EStG).`)
    // The same ten days hold for every regular expense that is also due in them, e.g. monthly
    // hosting. Whether an invoice is one of those, the ERP cannot tell, so it only points there.
    if (num(boundary?.n) > 0) hints.push(`${num(boundary?.n)} Rechnung(en) aus ${year} hast du erst vom 1. bis 10. Januar ${year + 1} bezahlt. Regelmäßige Ausgaben (z. B. monatliches Hosting), die in diesen Tagen auch fällig waren, gehören noch zu ${year} (§ 11 Abs. 2 EStG). Trag sie hier von Hand ein und zieh sie ${year + 1} wieder ab.`)
    if (num(firstDays?.n) > 0) hints.push(`${num(firstDays?.n)} Rechnung(en) aus dem Vorjahr hast du vom 1. bis 10. Januar ${year} bezahlt. Regelmäßige Ausgaben, die da auch fällig waren, gehören zu ${year - 1}. Zieh sie hier von Hand ab, falls du sie dort eingetragen hast.`)
    if (trips.length > 0 && entries.some(e => e.line === 'privateCar')) hints.push('Fahrten mit dem privaten Auto stehen auf der Seite „Fahrten“ und zusätzlich von Hand hier. Prüf, dass keine doppelt zählt.')
    const homeOffice = result.rows.find(r => r.key === 'homeOffice')?.cents ?? 0
    if (homeOffice > HOME_OFFICE_LIMIT) hints.push(`Die Tagespauschale ist auf ${euro(HOME_OFFICE_LIMIT)} im Jahr begrenzt; eingetragen sind ${euro(homeOffice)}.`)
    return { year, result, unknownAccounts, hints }
  }
}
