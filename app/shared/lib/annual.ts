// The yearly returns the ERP sends over ELSTER: the VAT return (Umsatzsteuererklärung, form
// USt 2 A) and the profit statement (Anlage EÜR, shared/lib/euer.ts). Pure, unit-tested; the
// database side is server/lib/erp/annual.ts. German UI text.
import { cleanText, euro, isoDate } from './erp'
import type { VatFields } from './vat'

export type AnnualKind = 'vat' | 'euer'
export const ANNUAL_KINDS: Record<AnnualKind, string> = { vat: 'Umsatzsteuererklärung', euer: 'Anlage EÜR' }
export const isAnnualKind = (value: unknown): value is AnnualKind => value === 'vat' || value === 'euer'

/** The years whose schemas server/lib/erp/annualXml.ts writes. A new year needs its schema checked first. */
export const ANNUAL_YEARS = [2026]

/** The lines of the VAT return a small business fills. Bases are whole euros, taxes cents. */
export interface AnnualVatFields {
  /** Line 53: own sales, tax free under § 19 Abs. 1 UStG, as received in the year. */
  revenueEuro: number
  /** Line 71: services from the EU (§ 13b Abs. 1 UStG). */
  euEuro: number
  euTaxCents: number
  /** Line 73: other § 13b cases, e.g. services from the US. */
  otherEuro: number
  otherTaxCents: number
  /** Line 124: the tax of the year. */
  taxCents: number
  /** Line 125: the tax of the monthly returns filed so far (due, whether paid or not). */
  prepaidCents: number
  /** Line 126: still to pay; negative means a refund. */
  finalCents: number
}

export interface AnnualVatMonth {
  fields: VatFields
  lines: { vatCase: string, baseCents: number | null }[]
  /** Kz 83 of the month's latest filed return; null if none was filed. */
  filedCents: number | null
}

/**
 * Adds the months up. The tax is the sum of the months' taxes, so a year whose months are all
 * filed ends at exactly 0,00 € and not at a cent from rounding the whole year again. The bases are
 * summed exactly and cut to whole euros once, as the form wants them.
 */
export function annualVat(months: AnnualVatMonth[], receivedCents: number): AnnualVatFields {
  const base = (vatCase: string) => Math.trunc(months.flatMap(m => m.lines).filter(l => l.vatCase === vatCase).reduce((s, l) => s + (l.baseCents ?? 0), 0) / 100)
  const sum = (key: 'kz47' | 'kz85') => months.reduce((s, m) => s + m.fields[key], 0)
  const euTaxCents = sum('kz47')
  const otherTaxCents = sum('kz85')
  const taxCents = euTaxCents + otherTaxCents
  const prepaidCents = months.reduce((s, m) => s + (m.filedCents ?? 0), 0)
  return { revenueEuro: Math.trunc(receivedCents / 100), euEuro: base('eu'), euTaxCents, otherEuro: base('foreign'), otherTaxCents, taxCents, prepaidCents, finalCents: taxCents - prepaidCents }
}

/** One line for Claude and the page: what the VAT return ends with. */
export function vatOutcome(f: AnnualVatFields): string {
  return f.finalCents === 0 ? 'Nichts mehr zu zahlen: Die Voranmeldungen decken die Steuer des Jahres.' : f.finalCents > 0 ? `Noch zu zahlen: ${euro(f.finalCents)}.` : `Du bekommst ${euro(-f.finalCents)} zurück.`
}

/** Deadline without a tax adviser: 31 July of the next year (§ 149 Abs. 2 AO), on a weekend the next Monday (§ 108 Abs. 3 AO). */
export function annualDueDate(year: number): string {
  const date = new Date(Date.UTC(year + 1, 6, 31))
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

export interface AnnualTransmission { id: number, kind: AnnualKind, test: boolean, ok: boolean, ticket: string | null, messages: string[], hasProtocol: boolean, createdAt: string }

/** What the page gets for one form. */
export interface AnnualForm {
  /** What stops any check or transmission, also a test. */
  blockers: string[]
  /** What only stops filing it for real. */
  problems: string[]
  /** Worth a look, but no obstacle. */
  hints: string[]
  /** Already filed over the ERP: the next one is a corrected return. */
  filed: boolean
}

/** The two yearly returns of a year, computed from the ERP's data. */
export interface AnnualOverview {
  year: number
  /** Whether the ERP can write the forms of this year. */
  supported: boolean
  dueDate: string
  businessType: string | null
  businessStartedOn: string | null
  vat: AnnualForm & { fields: AnnualVatFields | null }
  euer: AnnualForm
  transmissions: AnnualTransmission[]
}

/** What the page "Jahresabschluss" gets from /api/erp/annual. */
export interface AnnualState extends AnnualOverview {
  hasCertificate: boolean
  /** ELSTER settings that are missing (page "Umsatzsteuer"), for a real return and for a test. */
  missing: string[]
  missingTest: string[]
}

/** "Art des Betriebs" and the first day of the business as typed on the page; a German message if wrong. */
export function businessFromInput(body: Record<string, unknown>, today: string): { businessType: string | null, businessStartedOn: string | null } | string {
  const businessType = cleanText(body.businessType, 100)
  const text = typeof body.businessStartedOn === 'string' ? body.businessStartedOn.trim() : ''
  if (text === '') return { businessType, businessStartedOn: null }
  const businessStartedOn = isoDate(text)
  if (businessStartedOn === null || businessStartedOn > today) return 'Der Beginn des Betriebs ist kein gültiges Datum in der Vergangenheit.'
  return { businessType, businessStartedOn }
}
