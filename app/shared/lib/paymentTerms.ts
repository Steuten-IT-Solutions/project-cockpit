import { addDays, type Line, parsePercent, percentText, splitCents, totals } from '#shared/lib/erp'
import type { PaymentTerm } from '#shared/types/erp'

// Payment terms (Zahlungsbedingungen) and the cash discount (Skonto). Pure, shared by the
// forms in the browser, the server and the tests. The PHP side (src/Invoicing/Invoice.php)
// computes the Skonto with the same rule, so the PDF shows what the ERP expects.

/** What an invoice copies from a term: the payment period and optionally the Skonto. */
export interface PaymentConditions {
  paymentDays: number
  /** Skonto in basis points (200 = 2 %); null = none. */
  skontoBp: number | null
  /** Skonto period in days from the invoice date; null exactly when skontoBp is null. */
  skontoDays: number | null
}

/** The Skonto on a gross amount, rounded half up to cents (Invoice::skontoCents in PHP). */
export function skontoCents(grossCents: number, skontoBp: number | null): number {
  return skontoBp === null || grossCents <= 0 ? 0 : Math.floor((grossCents * skontoBp + 5000) / 10000)
}

/** Last day of the Skonto period for an invoice issued on a day; null without Skonto. */
export function skontoDate(issueDate: string, c: Pick<PaymentConditions, 'skontoBp' | 'skontoDays'>): string | null {
  return c.skontoBp === null || c.skontoDays === null ? null : addDays(issueDate, c.skontoDays)
}

/** In words, e.g. "7 Tage 2 % Skonto, 14 Tage ohne Abzug" or "14 Tage ohne Abzug". */
export function conditionsText(c: PaymentConditions): string {
  const net = c.paymentDays === 0 ? 'sofort ohne Abzug' : `${c.paymentDays} ${c.paymentDays === 1 ? 'Tag' : 'Tage'} ohne Abzug`
  if (c.skontoBp === null || c.skontoDays === null) return net
  return `${c.skontoDays} ${c.skontoDays === 1 ? 'Tag' : 'Tage'} ${percentText(c.skontoBp)}\u00A0% Skonto, ${net}`
}

/**
 * Checks the Skonto fields of a form: percent as text ("2" or "2,5"; empty = no Skonto) and
 * days. Returns the values or a German message.
 */
export function skontoFromForm(percent: unknown, days: unknown, paymentDays: number): Pick<PaymentConditions, 'skontoBp' | 'skontoDays'> | string {
  const text = typeof percent === 'number' ? String(percent).replace('.', ',') : typeof percent === 'string' ? percent.trim() : ''
  const bp = text === '' ? 0 : parsePercent(text)
  if (bp === null) return 'Das Skonto muss eine Prozentzahl wie 2 oder 2,5 sein.'
  if (bp === 0) return { skontoBp: null, skontoDays: null }
  if (bp >= 10000) return 'Das Skonto muss unter 100 % liegen.'
  const n = typeof days === 'number' ? days : typeof days === 'string' && /^\d{1,3}$/.test(days.trim()) ? Number(days) : Number.NaN
  if (!Number.isInteger(n) || n < 0) return 'Bitte die Skontofrist in Tagen angeben.'
  if (n > paymentDays) return 'Die Skontofrist darf nicht länger als das Zahlungsziel sein.'
  return { skontoBp: bp, skontoDays: n }
}

/**
 * The conditions a new invoice copies for a customer (the same rule as MasterData.conditionsFor):
 * its own active term, else the default term, else the settings' period without Skonto.
 */
export function conditionsFor(terms: PaymentTerm[], customerTermId: number | null, settingsDays: number): PaymentConditions {
  const active = terms.filter(t => !t.archived)
  const term = active.find(t => t.id === customerTermId) ?? active.find(t => t.isDefault)
  if (term === undefined) return { paymentDays: settingsDays, skontoBp: null, skontoDays: null }
  return { paymentDays: term.paymentDays, skontoBp: term.skontoBp, skontoDays: term.skontoBp === null ? null : term.skontoDays }
}

/** The Skonto percent as the forms show it: 200 → "2", 250 → "2,5"; null → "". */
export function skontoPercentText(skontoBp: number | null): string {
  return skontoBp === null ? '' : percentText(skontoBp)
}

/** The part of a Skonto that falls on one VAT rate: reduced taxable amount and output VAT. */
export interface SkontoShare { vatRate: number, netCents: number, taxCents: number }

/**
 * Splits a deducted Skonto (gross) over the invoice's VAT rates in proportion to their gross
 * amounts, and each part into net and VAT (§ 17 UStG: the taxable amount and the output VAT
 * shrink in the period of the payment). The parts add up exactly to the Skonto; VAT is
 * rounded half up to cents. A small business's invoice has only rate 0: all of it is net.
 */
export function skontoShares(lines: Pick<Line, 'quantityMilli' | 'unitPriceCents' | 'discountBp' | 'vatRate'>[], skontoGrossCents: number): SkontoShare[] {
  if (skontoGrossCents <= 0) return []
  const { groups } = totals(lines)
  const parts = splitCents(skontoGrossCents, groups.map(g => g.basis + g.tax))
  return groups.map((g, i) => {
    const part = parts[i]!
    const tax = g.rate === 0 ? 0 : Math.floor((2 * part * g.rate + 100 + g.rate) / (2 * (100 + g.rate)))
    return { vatRate: g.rate, netCents: part - tax, taxCents: tax }
  }).filter(s => s.netCents !== 0 || s.taxCents !== 0)
}
