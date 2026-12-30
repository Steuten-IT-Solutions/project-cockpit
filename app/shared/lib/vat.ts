// The VAT return (Umsatzsteuer-Voranmeldung) as far as the ERP can compute it. Today the
// company is a small business (§ 19 UStG): it charges no VAT on its own sales and may deduct
// no input tax, but it still owes the VAT on services bought from companies abroad, because
// there the buyer owes the tax instead of the seller (§ 13b UStG, "reverse charge";
// § 13b Abs. 5 applies even when the buyer is a small business). For those months a return
// has to be filed (§ 18 Abs. 4a UStG); months without such tax need none.
//
// Everything here is pure so that it can be unit-tested; server/lib/erp/vat.ts reads the
// database and calls it. Amounts are cents. German UI text.

/**
 * How an incoming invoice counts for the return:
 * - none: no § 13b tax (a German supplier, VAT rightly charged on the invoice, or goods bought abroad,
 *   which customs taxes on import instead).
 * - eu: a service of a company in another EU country (§ 13b Abs. 1) → Kennzahlen 46/47.
 * - foreign: any other § 13b case, above all a service of a company outside the EU
 *   (§ 13b Abs. 2 Nr. 1) → Kennzahlen 84/85.
 */
export type VatCase = 'none' | 'eu' | 'foreign'
export const VAT_CASES: VatCase[] = ['none', 'eu', 'foreign']

export const VAT_CASE_LABELS: Record<VatCase, string> = {
  none: 'Keine Steuer nach § 13b',
  eu: '§ 13b Abs. 1: Dienstleistung aus der EU (Kz 46/47)',
  foreign: '§ 13b Abs. 2: Leistung von außerhalb der EU (Kz 84/85)',
}

/** The other EU member states (Germany is home); Northern Ireland (XI) counts for goods only. */
export const EU_COUNTRIES = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']

/** Categories that are goods: bought abroad, they are taxed by customs (import VAT), not by § 13b. */
const GOODS_CATEGORIES = ['hardware', 'office']

/** The general VAT rate (§ 12 Abs. 1 UStG), which § 13b services almost always carry. */
export const VAT_RATE_PERCENT = 19

export interface VatSuggestion { vatCase: VatCase, sure: boolean, reason: string }

/**
 * The case the ERP proposes for an invoice. "sure" is false where a person should look: a foreign
 * invoice without VAT may still be goods, or a company abroad may have a German branch.
 * A foreign service with VAT on the invoice is one of those, too: if § 13b applies, the buyer owes
 * the tax even when the seller wrongly charged it (UStAE 13b.14 Abs. 1), e.g. because the seller
 * does not know the buyer's VAT id. The proposal stays "none", so no return changes by itself.
 */
export function suggestVatCase(invoice: { taxCents: number, category: string, rememberedCase?: VatCase | null, rememberedMixed?: boolean }, supplierCountry: string | null): VatSuggestion {
  // A choice made by hand for this supplier (or for the invoice a credit note belongs to) beats the
  // guess from country and VAT: the owner decided it once, e.g. "Google: § 13b Abs. 1" although
  // Google charges VAT. It stays a proposal; choosing another case on the invoice overrides it.
  if (invoice.rememberedCase) {
    return invoice.rememberedMixed === true
      ? { vatCase: invoice.rememberedCase, sure: false, reason: `Für diesen Lieferanten hast du schon verschiedene Fälle gewählt, zuletzt: ${VAT_CASE_LABELS[invoice.rememberedCase]}. Prüf, von welcher Firma die Rechnung kommt.` }
      : { vatCase: invoice.rememberedCase, sure: true, reason: `Übernommen aus deiner früheren Wahl (Lieferant oder zugehörige Rechnung): ${VAT_CASE_LABELS[invoice.rememberedCase]}.` }
  }
  const noCountry = supplierCountry === null || supplierCountry === ''
  if (invoice.taxCents !== 0) {
    // Without a country the ERP cannot tell a German supplier from a foreign one. Hiding such an
    // invoice as "VAT on the invoice, all fine" let foreign services go unnoticed, so ask instead.
    if (noCountry) {
      return { vatCase: 'none', sure: false, reason: 'Beim Lieferanten ist kein Land eingetragen. Trag es dort nach: Bei einer Firma im Ausland kann § 13b trotz Umsatzsteuer auf der Rechnung gelten.' }
    }
    const foreignService = supplierCountry !== 'DE' && !GOODS_CATEGORIES.includes(invoice.category)
    return foreignService
      ? { vatCase: 'none', sure: false, reason: 'Lieferant im Ausland, aber Umsatzsteuer auf der Rechnung. Bei einer Dienstleistung kann § 13b trotzdem gelten.' }
      : { vatCase: 'none', sure: true, reason: 'Auf der Rechnung steht Umsatzsteuer.' }
  }
  if (noCountry) return { vatCase: 'none', sure: false, reason: 'Beim Lieferanten ist kein Land eingetragen. Trag es dort nach, dann schlägt das ERP den Fall vor.' }
  if (supplierCountry === 'DE') return { vatCase: 'none', sure: true, reason: 'Lieferant in Deutschland.' }
  if (GOODS_CATEGORIES.includes(invoice.category)) {
    return { vatCase: 'none', sure: false, reason: 'Ware aus dem Ausland: dafür gilt die Einfuhrumsatzsteuer, nicht § 13b. Bei einer Dienstleistung bitte ändern.' }
  }
  if (EU_COUNTRIES.includes(supplierCountry)) return { vatCase: 'eu', sure: false, reason: 'Lieferant in der EU, Rechnung ohne Umsatzsteuer.' }
  return { vatCase: 'foreign', sure: false, reason: 'Lieferant außerhalb der EU, Rechnung ohne Umsatzsteuer.' }
}

/** One incoming invoice as the return needs it; discarded invoices are left out before. */
export interface VatInvoice {
  id: number
  supplierName: string
  number: string
  /** What was bought, if said. */
  description: string | null
  kind: string // 'invoice' or 'credit'
  issueDate: string
  netCents: number
  taxCents: number
  currency: string
  originalNetCents: number | null
  category: string
  supplierCountry: string | null
  /** Set by hand; null means the suggestion counts. */
  vatCase: VatCase | null
  /**
   * The case chosen by hand before: for a credit note the one of its invoice, otherwise the one of
   * the supplier's latest invoice with a chosen case. The ERP proposes it again (see suggestVatCase).
   */
  rememberedCase?: VatCase | null
  /** The supplier's invoices have different cases chosen, so the remembered one is only a guess. */
  rememberedMixed?: boolean
}

/** The official monthly rate (units of the currency per euro) per "USD 2026-11". */
export type RateTable = Map<string, number>
export const rateKey = (currency: string, period: string) => `${currency} ${period}`

/** "2026-11-27" → "2026-11". */
export const periodOf = (date: string) => date.slice(0, 7)

/**
 * The euro amount the tax is computed on, negative for a credit note (§ 17 UStG), or null when
 * the official rate is still missing. § 16 Abs. 6 UStG asks for the monthly average rate the
 * Federal Ministry of Finance publishes (BMF-Umrechnungskurse) for the month of the service;
 * the invoice month stands for that month here. The rate from the bank statement may only be used
 * with the tax office's permission (§ 16 Abs. 6 Satz 3), so it is not used.
 */
export function baseCents(invoice: VatInvoice, rates: RateTable): number | null {
  const sign = invoice.kind === 'credit' ? -1 : 1
  if (invoice.currency === 'EUR' || invoice.originalNetCents === null) return sign * invoice.netCents
  const rate = rates.get(rateKey(invoice.currency, periodOf(invoice.issueDate)))
  if (rate === undefined || !(rate > 0)) return null
  return sign * Math.round(invoice.originalNetCents / rate)
}

/** Rounds half away from zero, like the tax office's forms. */
const roundCents = (value: number) => Math.sign(value) * Math.round(Math.abs(value))

export interface VatLine { invoice: VatInvoice, vatCase: VatCase, suggested: VatSuggestion, baseCents: number | null }

export interface VatMonth {
  /** "2026-11" */
  period: string
  /** Due day of the return and the payment: the 10th of the next month, moved past weekends and holidays. */
  dueDate: string
  lines: VatLine[]
  /** Currencies whose official rate for this month is missing; the sums are incomplete without it. */
  missingRates: string[]
  /** The Kennzahlen with their values: bases in whole euros, taxes in cents. */
  fields: VatFields
}

/**
 * The fields of the form (Vordruck USt 1 A 2026) that apply to a small business with § 13b tax.
 * Bases (46, 84) are whole euros, as the form asks ("volle EUR"); taxes (47, 85) and the total
 * (83) are cents. Kennzahl 67 (input tax from § 13b) stays empty: a small business deducts no
 * input tax, because its own sales are tax free (§ 15 Abs. 2 Satz 1 Nr. 1 with § 19 Abs. 1 UStG).
 */
export interface VatFields { kz46: number, kz47: number, kz84: number, kz85: number, kz83: number }

/** Sums the lines of one month into the Kennzahlen. The tax is computed from the exact base in cents. */
export function vatFields(lines: { vatCase: VatCase, baseCents: number | null }[]): VatFields {
  const sum = (c: VatCase) => lines.filter(l => l.vatCase === c).reduce((s, l) => s + (l.baseCents ?? 0), 0)
  const eu = sum('eu')
  const foreign = sum('foreign')
  const kz47 = roundCents(eu * VAT_RATE_PERCENT / 100)
  const kz85 = roundCents(foreign * VAT_RATE_PERCENT / 100)
  // Whole euros, cut off towards zero (the cents of a base are left out, not rounded up).
  const euros = (cents: number) => Math.trunc(cents / 100)
  return { kz46: euros(eu), kz47, kz84: euros(foreign), kz85, kz83: kz47 + kz85 }
}

/**
 * Groups the invoices of a year into months with § 13b tax. Months without such an invoice are
 * left out: no return is due for them (§ 18 Abs. 4a UStG).
 */
export function vatMonths(invoices: VatInvoice[], rates: RateTable): VatMonth[] {
  const byPeriod = new Map<string, VatLine[]>()
  for (const invoice of invoices) {
    const suggested = suggestVatCase(invoice, invoice.supplierCountry)
    const vatCase = invoice.vatCase ?? suggested.vatCase
    if (vatCase === 'none') continue
    const period = periodOf(invoice.issueDate)
    byPeriod.set(period, [...(byPeriod.get(period) ?? []), { invoice, vatCase, suggested, baseCents: baseCents(invoice, rates) }])
  }
  return [...byPeriod.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, lines]) => ({
    period,
    dueDate: vatDueDate(period),
    lines: lines.sort((a, b) => a.invoice.issueDate.localeCompare(b.invoice.issueDate) || a.invoice.id - b.invoice.id),
    missingRates: [...new Set(lines.filter(l => l.baseCents === null).map(l => l.invoice.currency))].sort(),
    fields: vatFields(lines),
  }))
}

/**
 * The day from which the ERP fetches a month's official rate: the 5th of the next month. Before
 * that the ECB's monthly average may not hold the month's last reference rates yet (the BMF list
 * comes out at the start of the next month too). Until then a missing rate is not overdue.
 */
export function rateExpectedOn(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01-05` : `${y}-${String(m + 1).padStart(2, '0')}-05`
}

/** A rate that is not known yet but cannot be known yet either (month not long enough over). */
export function rateNotDueYet(period: string, today: string): boolean {
  return today < rateExpectedOn(period)
}

/** Invoices whose case is only a guess: the ones a person should check once. */
export function needsReview(invoice: VatInvoice): boolean {
  return invoice.vatCase === null && !suggestVatCase(invoice, invoice.supplierCountry).sure
}

/** Easter Sunday of a year (Gregorian calendar, anonymous algorithm by Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

const shift = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The public holidays in North Rhine-Westphalia, where the company sits (Meerbusch). Only they
 * move a deadline (§ 108 Abs. 3 AO counts the holidays at the tax office's place).
 */
export function holidaysNrw(year: number): Set<string> {
  const easter = easterSunday(year)
  const fixed = ['01-01', '05-01', '10-03', '11-01', '12-25', '12-26'].map(d => `${year}-${d}`)
  const moving = [-2, 1, 39, 50, 60].map(offset => shift(easter, offset)) // Good Friday, Easter Monday, Ascension, Whit Monday, Corpus Christi
  return new Set([...fixed, ...moving])
}

/**
 * The 10th day after the end of the month (§ 18 Abs. 1 Satz 1 UStG); a deadline that ends on a
 * Saturday, Sunday or holiday moves to the next working day (§ 108 Abs. 3 AO). The company has
 * no extension of the deadline (Dauerfristverlängerung).
 */
export function vatDueDate(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number]
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  let date = `${nextYear}-${String(nextMonth).padStart(2, '0')}-10`
  const holidays = holidaysNrw(nextYear)
  for (;;) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
    if (weekday !== 0 && weekday !== 6 && !holidays.has(date)) return date
    date = shift(date, 1)
  }
}

/** The Kennzahlen as stored with a filed return, to notice later changes. */
export function sameFields(a: VatFields, b: VatFields): boolean {
  return a.kz46 === b.kz46 && a.kz47 === b.kz47 && a.kz84 === b.kz84 && a.kz85 === b.kz85 && a.kz83 === b.kz83
}

/** "2026-11" → "November 2026". */
export function periodLabel(period: string): string {
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  return `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`
}

/** Parses an official rate as typed ("1,0856" or "1.0856"); null if it is no positive number with at most 6 decimals. */
export function parseRate(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(t)) return null
  const value = Number(t)
  return value > 0 ? value : null
}

/** The accounts a tax payment can come from; a payment from the private account is a contribution (Einlage). */
export const VAT_PAYMENT_ACCOUNTS = { business: 'Geschäftskonto', private: 'Privatkonto' } as const
export type VatPaymentAccount = keyof typeof VAT_PAYMENT_ACCOUNTS
export const isVatPaymentAccount = (value: unknown): value is VatPaymentAccount => value === 'business' || value === 'private'

/** A transfer of the tax of one month to the tax office, recorded by hand. */
export interface VatPayment {
  id: number
  period: string
  paidOn: string
  amountCents: number
  paidFrom: VatPaymentAccount
  note: string | null
  /** File name of the uploaded transfer confirmation, null without one. */
  receiptName: string | null
}

export interface VatPaymentStatus {
  /** What the tax office gets for the month: Kz 83 of the latest filed return, before filing the computed one. */
  dueCents: number
  paidCents: number
  /** Still to pay; negative if more was paid than is due (the office pays it back or sets it off). */
  openCents: number
}

/**
 * How much of a month's tax is paid. The amount owed is what was filed, because that is what the
 * tax office books; a change after filing only counts once the corrected return is filed.
 */
export function vatPaymentStatus(computedKz83: number, filedKz83: number | null, payments: { amountCents: number }[]): VatPaymentStatus {
  const dueCents = filedKz83 ?? computedKz83
  const paidCents = payments.reduce((s, p) => s + p.amountCents, 0)
  return { dueCents, paidCents, openCents: dueCents - paidCents }
}

/**
 * The reference of a tax transfer. The tax offices ask for the tax number, the kind of tax and
 * the period (finanzamt.nrw.de/zahlung), e.g. "123/4567/8901 Umsatzsteuer 08/2026".
 */
export function vatTransferReference(taxNumber: string, period: string): string {
  return `${taxNumber.trim()} Umsatzsteuer ${period.slice(5, 7)}/${period.slice(0, 4)}`
}

/** One field of a transfer: what the page shows and what the copy button puts on the clipboard. */
export interface VatTransferField { label: string, shown: string, copied: string }

/**
 * The transfer details field by field. Banking apps fill one field per paste (Revolut recognised
 * only the IBAN in a pasted block), so each field gets its own copy button. The IBAN is shown in
 * groups of four but copied without spaces; the amount is copied without currency.
 */
export function vatTransferFields(bank: { holder: string, iban: string, bic: string | null }, amountCents: number, reference: string): VatTransferField[] {
  const amount = (amountCents / 100).toFixed(2).replace('.', ',')
  return [
    { label: 'Empfänger', shown: bank.holder, copied: bank.holder },
    { label: 'IBAN', shown: bank.iban.replace(/(.{4})/gu, '$1 ').trim(), copied: bank.iban },
    ...(bank.bic === null ? [] : [{ label: 'BIC', shown: bank.bic, copied: bank.bic }]),
    { label: 'Betrag', shown: `${amount} €`, copied: amount },
    { label: 'Verwendungszweck', shown: reference, copied: reference },
  ]
}

/**
 * The text of a GiroCode (EPC QR code, EPC069-12 version 002) for the transfer: banking apps that
 * scan it fill recipient, IBAN, amount and reference at once. Lines: service tag, version,
 * character set (1 = UTF-8), SEPA credit transfer, BIC, name (max 70), IBAN, amount, purpose code,
 * structured reference, unstructured reference (max 140).
 */
export function epcQrText(bank: { holder: string, iban: string, bic: string | null }, amountCents: number, reference: string): string {
  return [
    'BCD', '002', '1', 'SCT',
    bank.bic ?? '',
    bank.holder.slice(0, 70),
    bank.iban,
    `EUR${(amountCents / 100).toFixed(2)}`,
    '',
    '',
    reference.slice(0, 140),
  ].join('\n')
}
