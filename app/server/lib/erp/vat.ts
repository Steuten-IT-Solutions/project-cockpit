import type { Pool } from 'mysql2/promise'
import { needsReview, periodOf, rateKey, sameFields, suggestVatCase, VAT_CASES, vatMonths, type RateTable, type VatCase, type VatFields, type VatInvoice, type VatMonth, vatDueDate, vatFields } from '#shared/lib/vat'
import { fetchEcbMonthlyRates } from './ecbRates'
import { exec, num, one, rows } from './sql'

// Database side of the VAT return (page "Umsatzsteuer"): reads incoming invoices, the official
// exchange rates and the filed returns; the computing itself is in shared/lib/vat.ts.

export interface VatReturnRecord {
  id: number
  period: string
  fields: VatFields
  corrected: boolean
  method: 'manual' | 'elster'
  filedOn: string
  ticket: string | null
  note: string | null
  createdAt: string
}

export interface VatPeriod extends VatMonth {
  /** Every return filed for this month, the newest last. */
  filed: VatReturnRecord[]
  /** The values differ from the latest filed return: a corrected return is needed. */
  changedSinceFiling: boolean
}

export interface VatYear {
  year: number
  months: VatPeriod[]
  /** Foreign invoices without VAT that nobody has checked yet. */
  review: { invoice: VatInvoice, suggestion: ReturnType<typeof suggestVatCase> }[]
  /** All invoices of the year whose case can be set by hand: foreign or without VAT. */
  foreign: { invoice: VatInvoice, suggestion: ReturnType<typeof suggestVatCase> }[]
  /** The rates that the year's § 13b invoices in other currencies need, with the value if known. */
  rates: { currency: string, period: string, rate: number | null, source: 'ecb' | 'manual' | null }[]
}

const day = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10))

export class VatRepository {
  constructor(private readonly pool: Pool) {}

  /** The incoming invoices of a year (not discarded), as the return needs them. */
  async invoices(year: number): Promise<VatInvoice[]> {
    const list = await rows<Record<string, unknown>>(this.pool, `SELECT i.id, s.name AS supplierName, i.number, i.kind, i.issue_date AS issueDate,
      i.net_cents AS netCents, i.tax_cents AS taxCents, i.currency, i.original_net_cents AS originalNetCents, i.category,
      s.country AS supplierCountry, i.vat_case AS vatCase
      FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.status <> 'discarded' AND i.issue_date BETWEEN ? AND ? ORDER BY i.issue_date, i.id`, [`${year}-01-01`, `${year}-12-31`])
    return list.map(r => ({
      id: num(r.id), supplierName: String(r.supplierName), number: String(r.number), kind: String(r.kind), issueDate: day(r.issueDate),
      netCents: num(r.netCents), taxCents: num(r.taxCents), currency: String(r.currency),
      originalNetCents: r.originalNetCents === null ? null : num(r.originalNetCents), category: String(r.category),
      supplierCountry: r.supplierCountry === null ? null : String(r.supplierCountry),
      vatCase: VAT_CASES.includes(r.vatCase as VatCase) ? r.vatCase as VatCase : null,
    }))
  }

  async rates(): Promise<RateTable> {
    return new Map([...(await this.rateRows()).entries()].map(([key, r]) => [key, r.rate]))
  }

  private async rateRows(): Promise<Map<string, { rate: number, source: 'ecb' | 'manual' }>> {
    const list = await rows<{ currency: string, period: string, rate: unknown, source: string }>(this.pool, 'SELECT currency, period, rate, source FROM vat_exchange_rates')
    return new Map(list.map(r => [rateKey(r.currency, r.period), { rate: Number(r.rate), source: r.source === 'manual' ? 'manual' : 'ecb' }]))
  }

  /** Stores a rate typed in by hand; null removes it (the next page view fetches it from the ECB again). */
  async saveRate(currency: string, period: string, rate: number | null, source: 'ecb' | 'manual', now: string): Promise<void> {
    if (rate === null) {
      await exec(this.pool, 'DELETE FROM vat_exchange_rates WHERE currency = ? AND period = ?', [currency, period])
      return
    }
    await exec(this.pool, `INSERT INTO vat_exchange_rates (currency, period, rate, source, updated_at) VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE rate = VALUES(rate), source = VALUES(source), updated_at = VALUES(updated_at)`, [currency, period, rate.toFixed(6), source, now])
  }

  /**
   * Fetches the missing official rates the year's § 13b invoices need from the ECB. Only finished
   * months, and the last month only from the 5th of the next one on: before that the ECB's
   * average may not include the month's last reference rates yet. Returns how many were stored.
   */
  async fillRates(year: number, today: string, now: string, fetchImpl: typeof fetch = fetch): Promise<number> {
    const currentPeriod = periodOf(today)
    const previous = previousPeriod(currentPeriod)
    const [invoices, known] = await Promise.all([this.invoices(year), this.rates()])
    const missing = new Map<string, string[]>()
    for (const m of vatMonths(invoices, known)) {
      if (m.period >= currentPeriod || (m.period === previous && Number(today.slice(8, 10)) < 5)) continue
      for (const currency of m.missingRates) missing.set(currency, [...(missing.get(currency) ?? []), m.period])
    }
    let stored = 0
    for (const [currency, periods] of missing) {
      const fetched = await fetchEcbMonthlyRates(currency, periods[0]!, periods.at(-1)!, fetchImpl)
      for (const period of periods) {
        const rate = fetched.get(period)
        if (rate === undefined) continue
        await this.saveRate(currency, period, rate, 'ecb', now)
        stored++
      }
    }
    return stored
  }

  /** Sets the case by hand; null returns to the suggestion. False if the invoice does not exist. */
  async setCase(id: number, vatCase: VatCase | null, now: string): Promise<boolean> {
    const result = await exec(this.pool, 'UPDATE incoming_invoices SET vat_case = ?, updated_at = ? WHERE id = ?', [vatCase, now, id])
    return result.affectedRows > 0
  }

  async filed(year: number): Promise<VatReturnRecord[]> {
    const list = await rows<Record<string, unknown>>(this.pool, `SELECT id, period, fields_json AS fieldsJson, corrected, method, filed_on AS filedOn,
      ticket, note, created_at AS createdAt FROM vat_returns WHERE period LIKE ? ORDER BY period, id`, [`${year}-%`])
    return list.map(r => ({
      id: num(r.id), period: String(r.period), fields: JSON.parse(String(r.fieldsJson)) as VatFields, corrected: num(r.corrected) === 1,
      method: r.method === 'elster' ? 'elster' : 'manual', filedOn: day(r.filedOn), ticket: r.ticket === null ? null : String(r.ticket),
      note: r.note === null ? null : String(r.note), createdAt: String(r.createdAt),
    }))
  }

  /** Everything the page shows for a year. */
  async year(year: number): Promise<VatYear> {
    const [invoices, rateRows, filed] = await Promise.all([this.invoices(year), this.rateRows(), this.filed(year)])
    const rates: RateTable = new Map([...rateRows.entries()].map(([key, r]) => [key, r.rate]))
    const computed = vatMonths(invoices, rates)
    // A month with a filed return stays visible even if its invoices were moved away since,
    // because then a corrected return (with zero) is needed.
    const periods = [...new Set([...computed.map(m => m.period), ...filed.map(f => f.period)])].sort()
    const months: VatPeriod[] = periods.map((period) => {
      const month = computed.find(m => m.period === period) ?? emptyMonth(period)
      const records = filed.filter(f => f.period === period)
      const latest = records.at(-1)
      return { ...month, filed: records, changedSinceFiling: latest !== undefined && !sameFields(latest.fields, month.fields) }
    })
    const foreign = invoices
      .filter(i => i.vatCase !== null || !suggestVatCase(i, i.supplierCountry).sure || suggestVatCase(i, i.supplierCountry).vatCase !== 'none')
      .map(invoice => ({ invoice, suggestion: suggestVatCase(invoice, invoice.supplierCountry) }))
    const needed = new Map<string, { currency: string, period: string }>()
    for (const m of computed) {
      for (const l of m.lines) {
        if (l.invoice.currency !== 'EUR') needed.set(rateKey(l.invoice.currency, periodOf(l.invoice.issueDate)), { currency: l.invoice.currency, period: periodOf(l.invoice.issueDate) })
      }
    }
    return {
      year,
      months,
      review: foreign.filter(f => needsReview(f.invoice)),
      foreign,
      rates: [...needed.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, r]) => ({ ...r, rate: rateRows.get(key)?.rate ?? null, source: rateRows.get(key)?.source ?? null })),
    }
  }

  /** Records a return as filed with the values computed now. */
  async recordFiled(period: string, filedOn: string, method: 'manual' | 'elster', ticket: string | null, note: string | null, userId: number | null, now: string): Promise<VatReturnRecord> {
    const year = Number(period.slice(0, 4))
    const data = await this.year(year)
    const month = data.months.find(m => m.period === period)
    if (month === undefined) throw new VatError('Für diesen Monat gibt es nichts zu melden.')
    if (month.missingRates.length > 0) throw new VatError(`Erst den amtlichen Kurs für ${month.missingRates.join(', ')} eintragen.`)
    const corrected = month.filed.length > 0
    const result = await exec(this.pool, `INSERT INTO vat_returns (period, fields_json, corrected, method, filed_on, ticket, note, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [period, JSON.stringify(month.fields), corrected ? 1 : 0, method, filedOn, ticket, note, userId, now])
    const record = await one<{ createdAt: string }>(this.pool, 'SELECT created_at AS createdAt FROM vat_returns WHERE id = ?', [result.insertId])
    return { id: result.insertId, period, fields: month.fields, corrected, method, filedOn, ticket, note, createdAt: String(record?.createdAt ?? now) }
  }
}

/** "2026-01" → "2025-12". */
export function previousPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** A month that had a return filed but no § 13b invoice any more. */
function emptyMonth(period: string): VatMonth {
  return { period, dueDate: vatDueDate(period), lines: [], missingRates: [], fields: vatFields([]) }
}

export class VatError extends Error {}
