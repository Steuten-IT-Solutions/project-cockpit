import type { Pool } from 'mysql2/promise'
import { isVatPaymentAccount, needsReview, periodLabel, periodOf, rateKey, sameFields, suggestVatCase, VAT_CASES, vatMonths, vatPaymentStatus, type RateTable, type VatCase, type VatFields, type VatInvoice, type VatMonth, type VatPayment, type VatPaymentAccount, type VatPaymentStatus, vatDueDate, vatFields } from '#shared/lib/vat'
import { parseAmount } from '#shared/lib/costs'
import { euro, euroPending } from '#shared/lib/erp'
import { fetchEcbMonthlyRates } from './ecbRates'
import { amountCents, dateIso } from './extract'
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
  /** Transfers to the tax office for this month, the oldest first. */
  payments: VatPayment[]
  payment: VatPaymentStatus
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

/**
 * The VAT on the invoice. While the euro amount is unknown (not debited yet) the euro tax is 0, so
 * the tax in the invoice's own currency is used: only whether there is any matters for the case.
 */
function vatShown(r: Record<string, unknown>): number {
  const amounts = { currency: String(r.currency), grossCents: num(r.grossCents), originalNetCents: num(r.originalNetCents), originalTaxCents: num(r.originalTaxCents) }
  return euroPending(amounts) ? amounts.originalTaxCents : num(r.taxCents)
}

const asCase = (v: unknown): VatCase | null => VAT_CASES.includes(v as VatCase) ? v as VatCase : null

/** The case chosen before: a credit note's own invoice wins over the supplier's latest choice. */
function remembered(r: Record<string, unknown>): { rememberedCase: VatCase | null, rememberedMixed: boolean } {
  const related = asCase(r.relatedCase)
  if (related !== null) return { rememberedCase: related, rememberedMixed: false }
  return { rememberedCase: asCase(r.supplierCase), rememberedMixed: Boolean(Number(r.rememberedMixed)) }
}

export class VatRepository {
  constructor(private readonly pool: Pool) {}

  /** The incoming invoices of a year (not discarded), as the return needs them. */
  async invoices(year: number): Promise<VatInvoice[]> {
    const list = await rows<Record<string, unknown>>(this.pool, `SELECT i.id, s.name AS supplierName, i.number, i.kind, i.issue_date AS issueDate,
      i.net_cents AS netCents, i.tax_cents AS taxCents, i.currency, i.original_net_cents AS originalNetCents,
      i.original_tax_cents AS originalTaxCents, i.gross_cents AS grossCents, i.category,
      s.country AS supplierCountry, i.vat_case AS vatCase,
      -- The case chosen by hand before, proposed again: a credit note takes the one of its invoice,
      -- otherwise the supplier's latest invoice with a chosen case counts (any year).
      (SELECT r.vat_case FROM incoming_invoices r WHERE r.id = i.related_incoming_id) AS relatedCase,
      (SELECT p.vat_case FROM incoming_invoices p
        WHERE p.supplier_id = i.supplier_id AND p.id <> i.id AND p.kind = 'invoice' AND p.status <> 'discarded' AND p.vat_case IS NOT NULL
        ORDER BY p.issue_date DESC, p.id DESC LIMIT 1) AS supplierCase,
      -- Several different cases chosen for one supplier (Anthropic bills from the US and from Ireland
      -- under one supplier): then the proposal is only a guess and asks to be checked.
      (SELECT COUNT(DISTINCT p.vat_case) FROM incoming_invoices p
        WHERE p.supplier_id = i.supplier_id AND p.id <> i.id AND p.kind = 'invoice' AND p.status <> 'discarded' AND p.vat_case IS NOT NULL) > 1 AS rememberedMixed
      FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.status <> 'discarded' AND i.issue_date BETWEEN ? AND ? ORDER BY i.issue_date, i.id`, [`${year}-01-01`, `${year}-12-31`])
    return list.map(r => ({
      id: num(r.id), supplierName: String(r.supplierName), number: String(r.number), kind: String(r.kind), issueDate: day(r.issueDate),
      netCents: num(r.netCents), taxCents: vatShown(r), currency: String(r.currency),
      originalNetCents: r.originalNetCents === null ? null : num(r.originalNetCents), category: String(r.category),
      supplierCountry: r.supplierCountry === null ? null : String(r.supplierCountry),
      vatCase: VAT_CASES.includes(r.vatCase as VatCase) ? r.vatCase as VatCase : null,
      ...remembered(r),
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
    const [invoices, rateRows, filed, payments] = await Promise.all([this.invoices(year), this.rateRows(), this.filed(year), this.payments(year)])
    const rates: RateTable = new Map([...rateRows.entries()].map(([key, r]) => [key, r.rate]))
    const computed = vatMonths(invoices, rates)
    // A month with a filed return (or a payment) stays visible even if its invoices were moved
    // away since, because then a corrected return (with zero) is needed.
    const periods = [...new Set([...computed.map(m => m.period), ...filed.map(f => f.period), ...payments.map(p => p.period)])].sort()
    const months: VatPeriod[] = periods.map((period) => {
      const month = computed.find(m => m.period === period) ?? emptyMonth(period)
      const records = filed.filter(f => f.period === period)
      const paid = payments.filter(p => p.period === period)
      const latest = records.at(-1)
      return {
        ...month,
        filed: records,
        changedSinceFiling: latest !== undefined && !sameFields(latest.fields, month.fields),
        payments: paid,
        payment: vatPaymentStatus(month.fields.kz83, latest?.fields.kz83 ?? null, paid),
      }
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

  async payments(year: number): Promise<VatPayment[]> {
    const list = await rows<Record<string, unknown>>(this.pool, `SELECT id, period, paid_on AS paidOn, amount_cents AS amountCents, paid_from AS paidFrom, note,
      receipt_name AS receiptName FROM vat_payments WHERE period LIKE ? ORDER BY period, paid_on, id`, [`${year}-%`])
    return list.map(r => ({
      id: num(r.id), period: String(r.period), paidOn: day(r.paidOn), amountCents: num(r.amountCents),
      paidFrom: isVatPaymentAccount(r.paidFrom) ? r.paidFrom : 'business', note: r.note === null ? null : String(r.note),
      receiptName: r.receiptName === null ? null : String(r.receiptName),
    }))
  }

  /**
   * Records a transfer of a month's tax to the tax office. Only for months that have a return
   * (computed or filed), so a typo in the month does not create a payment nobody finds again.
   */
  async addPayment(input: VatPaymentInput, userId: number | null, now: string, receipt: VatReceipt | null = null): Promise<VatPayment> {
    const data = await this.year(Number(input.period.slice(0, 4)))
    if (!data.months.some(m => m.period === input.period)) throw new VatError('Für diesen Monat gibt es keine Voranmeldung.')
    if (input.paidOn < `${input.period}-01`) throw new VatError('Die Zahlung kann nicht vor dem Monat selbst liegen.')
    const result = await exec(this.pool, `INSERT INTO vat_payments (period, paid_on, amount_cents, paid_from, note, receipt_name, receipt_type, receipt, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [input.period, input.paidOn, input.amountCents, input.paidFrom, input.note,
      receipt?.name ?? null, receipt?.type ?? null, receipt?.content ?? null, userId, now])
    return { id: result.insertId, ...input, receiptName: receipt?.name ?? null }
  }

  /** Attaches (or replaces) the transfer confirmation of a payment. False if the payment does not exist. */
  async attachReceipt(id: number, receipt: VatReceipt): Promise<boolean> {
    const result = await exec(this.pool, 'UPDATE vat_payments SET receipt_name = ?, receipt_type = ?, receipt = ? WHERE id = ?', [receipt.name, receipt.type, receipt.content, id])
    return result.affectedRows > 0
  }

  async receipt(id: number): Promise<VatReceipt | null> {
    const row = await one<{ name: string | null, type: string | null, content: Buffer | null }>(this.pool,
      'SELECT receipt_name AS name, receipt_type AS type, receipt AS content FROM vat_payments WHERE id = ?', [id])
    if (row === null || row === undefined || row.name === null || row.type === null || row.content === null) return null
    return { name: row.name, type: row.type, content: Buffer.from(row.content) }
  }

  /** The month of a payment, null if it does not exist. */
  async paymentPeriod(id: number): Promise<string | null> {
    const row = await one<{ period: string }>(this.pool, 'SELECT period FROM vat_payments WHERE id = ?', [id])
    return row?.period ?? null
  }

  /** Whether this very confirmation is already attached to a payment of the month (dropped twice). */
  async hasReceipt(period: string, content: Buffer): Promise<boolean> {
    return (await one(this.pool, 'SELECT id FROM vat_payments WHERE period = ? AND receipt = ?', [period, content])) !== null
  }

  /** Removes a payment typed in by mistake. False if it does not exist. */
  async deletePayment(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM vat_payments WHERE id = ?', [id])).affectedRows > 0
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

export type VatPaymentInput = Omit<VatPayment, 'id' | 'receiptName'>

export interface VatReceipt { name: string, type: string, content: Buffer }

/**
 * What a transfer confirmation says, read from its text: the amount (the open amount if it
 * appears, otherwise the only amount on it) and the latest date between the month's start and
 * today. Null where it is not clear; the page then asks to note the payment by hand.
 */
export function readReceipt(text: string, openCents: number, period: string, today: string): { amountCents: number | null, paidOn: string | null, otherPeriod: string | null } {
  const found = [...new Set([...text.matchAll(RECEIPT_AMOUNT)].map(m => amountCents(m[0].replace(/^-/u, ''))).filter((v): v is number => v !== null && v > 0))]
  const amount = found.includes(openCents) ? openCents : found.length === 1 ? found[0]! : null
  // The latest day counts: a confirmation may also name the invoice or the period, which are older.
  let paidOn: string | null = null
  for (const line of text.split('\n')) {
    const date = dateIso(line)
    if (date !== null && date >= `${period}-01` && date <= today && (paidOn === null || date > paidOn)) paidOn = date
  }
  // The reference the page suggests ("… Umsatzsteuer 08/2026") names the month: a confirmation
  // for another month must not be booked here.
  const ref = /Umsatzsteuer\s+(0[1-9]|1[0-2])\/(\d{4})/u.exec(text)
  const named = ref === null ? null : `${ref[2]}-${ref[1]}`
  return { amountCents: amount, paidOn, otherPeriod: named !== null && named !== period ? named : null }
}
// An amount with two decimals that is not part of a longer number (IBANs, references).
const RECEIPT_AMOUNT = /(?<![\d.,])-?\d{1,3}(?:[.,]\d{3})*[.,]\d{2}(?![\d.,]?\d)/gu

/**
 * Checks a payment as typed on the page or sent by Claude: month "2026-08", day of the transfer
 * (not in the future), amount in euros as text ("3,28") and the account. Returns the German
 * message for the user if something is wrong.
 */
export function vatPaymentFromInput(body: Record<string, unknown>, today: string): VatPaymentInput | string {
  const period = typeof body.period === 'string' ? body.period : ''
  const paidOn = typeof body.paidOn === 'string' ? body.paidOn : ''
  const amountCents = typeof body.amount === 'string' ? parseAmount(body.amount) : null
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return 'Ungültiger Monat.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn)) || paidOn > today) return 'Bitte den Tag der Zahlung angeben (nicht in der Zukunft).'
  if (amountCents === null || amountCents === 0) return 'Bitte den gezahlten Betrag in Euro angeben, z. B. 3,28.'
  if (!isVatPaymentAccount(body.paidFrom)) return 'Bitte angeben, von welchem Konto du gezahlt hast.'
  const note = typeof body.note === 'string' && body.note.trim() !== '' ? body.note.trim().slice(0, 255) : null
  return { period, paidOn, amountCents, paidFrom: body.paidFrom, note }
}

/**
 * Notes a new payment for `period` from the text of its transfer confirmation (see readReceipt)
 * and keeps the confirmation with it. Returns the message for the user; throws a VatError with
 * the German reason if the month, the amount or the day is not clear, so nothing half-read is
 * stored. Used by the page "Umsatzsteuer" and by the Ablage (server/lib/erp/drop.ts).
 */
export async function paymentFromReceipt(vat: VatRepository, input: {
  period: string, paidFrom: VatPaymentAccount, text: string, problem: string | null, receipt: VatReceipt, userId: number | null, now: string, today: string
}): Promise<string> {
  const { period } = input
  const month = (await vat.year(Number(period.slice(0, 4)))).months.find(m => m.period === period)
  if (month === undefined) throw new VatError(`Für ${periodLabel(period)} gibt es keine Voranmeldung.`)
  if (await vat.hasReceipt(period, input.receipt.content)) throw new VatError(`Diese Überweisungsbestätigung ist bei ${periodLabel(period)} schon vermerkt.`)
  const read = readReceipt(input.text, month.payment.openCents, period, input.today)
  if (read.otherPeriod !== null) throw new VatError(`Laut Verwendungszweck gehört diese Überweisung zu ${periodLabel(read.otherPeriod)}. Bitte dort hochladen.`)
  if (read.amountCents === null || read.paidOn === null) {
    const missing = [read.amountCents === null ? 'den Betrag' : null, read.paidOn === null ? 'das Datum' : null].filter(Boolean).join(' und ')
    throw new VatError(`In der Bestätigung habe ich ${missing} nicht sicher erkannt${input.problem ? ` (${input.problem})` : ''}. Bitte die Zahlung unter Umsatzsteuer von Hand vermerken und die Bestätigung danach anhängen.`)
  }
  await vat.addPayment({ period, paidOn: read.paidOn, amountCents: read.amountCents, paidFrom: input.paidFrom, note: null }, input.userId, input.now, input.receipt)
  const left = month.payment.openCents - read.amountCents
  return `Zahlung von ${euro(read.amountCents)} am ${read.paidOn.split('-').reverse().join('.')} für ${periodLabel(period)} vermerkt`
    + (left > 0 ? `; offen bleiben ${euro(left)}.` : left < 0 ? `; das sind ${euro(-left)} mehr als fällig.` : '.')
}
