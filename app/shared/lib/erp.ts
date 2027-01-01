import { parseAmount } from './costs'
import { decimal } from './format'
import { greeting, type PersonName } from './personName'
import { dateIn, DEFAULT_MAIL_TEXTS, type DocumentKind, documentWord, type Language, moneyIn, ourDocumentIn, REMINDER_TITLES } from './language'

// Rules of the ERP shared by the pages (live totals while typing) and the server (the
// figures that are stored and printed). Amounts are whole cents in EUR, quantities
// thousandths (1,5 Std. = 1500). The rounding is the same as in the PHP e-invoice code
// (src/Invoicing/InvoiceLine.php and Invoice.php), so screen, PDF and XML always agree.

/** UN/ECE Recommendation 20 unit codes, as src/Invoicing/InvoiceLine.php accepts them. */
export const UNITS: Record<string, string> = { C62: 'Stück', HUR: 'Std.', DAY: 'Tag(e)', MON: 'Monat(e)', LS: 'pauschal' }

/** VAT rates in percent. A small business (§ 19 UStG) may only use 0. */
export const VAT_RATES = [19, 7, 0] as const

export const CUSTOMER_KINDS: Record<string, string> = { business: 'Unternehmen', private: 'Privatperson' }

export const SMALL_BUSINESS_NOTE = 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).'

export interface Line {
  name: string
  description: string | null
  quantityMilli: number
  unit: string
  unitPriceCents: number
  vatRate: number
  /** Discount on the line in hundredths of a percent: 1000 = 10 %, 0 = none. */
  discountBp: number
  /** Why the discount is given ("Treuerabatt"), printed beside it; null without a discount. */
  discountReason?: string | null
  /**
   * Service period of the line (YYYY-MM-DD), e.g. the maintenance year of a recurring
   * invoice. Only invoice lines store it; both or neither are set.
   */
  periodFrom?: string | null
  periodTo?: string | null
}

/** A line as typed into the form: quantity and price as German text. */
export interface LineForm {
  name: string
  description: string
  quantity: string
  unit: string
  price: string
  vatRate: number
  /** Discount in percent as German text ("10", "12,5"); empty for none. */
  discount: string
  /** Reason for the discount, optional; ignored without a discount. */
  discountReason?: string
  /** Service period (YYYY-MM-DD); empty for none. Only invoices show these fields. */
  periodFrom?: string
  periodTo?: string
}

type Priced = Pick<Line, 'quantityMilli' | 'unitPriceCents'> & { discountBp?: number }

/** Quantity times price in cents, rounded half up, before any discount (InvoiceLine::amountBeforeDiscountCents()). */
export function lineBeforeDiscount(line: Priced): number {
  return Math.floor((line.quantityMilli * line.unitPriceCents + 500) / 1000)
}

/** The discount of a line in cents, rounded half up (InvoiceLine::discountCents()). */
export function lineDiscount(line: Priced): number {
  return Math.floor((lineBeforeDiscount(line) * (line.discountBp ?? 0) + 5000) / 10000)
}

/** Net amount of a line in cents after the discount (like InvoiceLine::netCents()). */
export function lineNet(line: Priced): number {
  return lineBeforeDiscount(line) - lineDiscount(line)
}

export interface VatGroup { category: 'S' | 'E', rate: number, basis: number, tax: number }

/** Net, VAT per rate and gross, like Invoice::vatBreakdown(): the tax is computed per rate on its sum. */
export function totals(lines: (Priced & Pick<Line, 'vatRate'>)[]): { net: number, tax: number, gross: number, groups: VatGroup[] } {
  const groups = new Map<number, VatGroup>()
  for (const line of lines) {
    const group = groups.get(line.vatRate) ?? { category: line.vatRate === 0 ? 'E' : 'S', rate: line.vatRate, basis: 0, tax: 0 }
    group.basis += lineNet(line)
    groups.set(line.vatRate, group)
  }
  const list = [...groups.values()].sort((a, b) => b.rate - a.rate)
  for (const group of list) {
    group.tax = Math.floor((group.basis * group.rate + 50) / 100)
  }
  const net = list.reduce((sum, g) => sum + g.basis, 0)
  const tax = list.reduce((sum, g) => sum + g.tax, 0)
  return { net, tax, gross: net + tax, groups: list }
}

/** "1", "1,5", "0,25" or "1.000" in thousandths; null if not a positive quantity with up to 3 decimals. */
export function parseQuantity(input: string): number | null {
  let value = input.trim().replaceAll(' ', '')
  if (/^\d{1,3}(\.\d{3})+(,\d{1,3})?$/.test(value)) value = value.replaceAll('.', '')
  const m = /^(\d{1,6})(?:[.,](\d{1,3}))?$/.exec(value)
  if (m === null) return null
  const milli = Number.parseInt(m[1]!, 10) * 1000 + Number.parseInt((m[2] ?? '0').padEnd(3, '0'), 10)
  return milli > 0 ? milli : null
}

/** "10", "12,5" or "" (none) as hundredths of a percent; null unless 0 to 100 with up to 2 decimals. */
export function parsePercent(input: string): number | null {
  const value = input.trim().replace(/\s*%$/, '')
  if (value === '') return 0
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(value)
  if (m === null) return null
  const bp = Number.parseInt(m[1]!, 10) * 100 + Number.parseInt((m[2] ?? '0').padEnd(2, '0'), 10)
  return bp <= 10000 ? bp : null
}

/** 1000 → "10", 1250 → "12,5", 0 → "" (like InvoicePdf::percent() without the sign). */
export function percentText(bp: number): string {
  if (bp === 0) return ''
  const fraction = (bp % 100).toString().padStart(2, '0').replace(/0+$/, '')
  return fraction === '' ? String(Math.floor(bp / 100)) : `${Math.floor(bp / 100)},${fraction}`
}

/**
 * Splits an amount by shares in basis points, so that the parts add up to the amount
 * exactly: each part is rounded down, and the cents left over go to the parts with the
 * largest remainders (first ones first on a tie).
 */
export function splitCents(totalCents: number, sharesBp: number[]): number[] {
  const sum = sharesBp.reduce((a, b) => a + b, 0)
  if (sum === 0) return sharesBp.map(() => 0)
  const exact = sharesBp.map(bp => totalCents * bp / sum)
  const parts = exact.map(Math.floor)
  let left = totalCents - parts.reduce((a, b) => a + b, 0)
  const order = exact.map((v, i) => ({ i, r: v - Math.floor(v) })).sort((a, b) => b.r - a.r || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    parts[i]! += 1
    left -= 1
  }
  return parts
}

/** Currencies of incoming invoices; amounts in another one are converted to euros. */
export const CURRENCIES: Record<string, string> = { EUR: 'Euro (€)', USD: 'US-Dollar ($)', GBP: 'Britisches Pfund (£)', CHF: 'Schweizer Franken (CHF)' }

/**
 * The euro amounts of an invoice in another currency: the euro total (e.g. as debited
 * from the bank account) is split into net and tax in the proportion of the invoice's own
 * net and tax, so that both add up to the total exactly.
 */
export function euroParts(euroGrossCents: number, originalNetCents: number, originalTaxCents: number): { netCents: number, taxCents: number } {
  const total = originalNetCents + originalTaxCents
  const netCents = total === 0 ? euroGrossCents : Math.round(euroGrossCents * originalNetCents / total)
  return { netCents, taxCents: euroGrossCents - netCents }
}

/** The amounts of an incoming invoice that tell whether its euro amount is known. */
export interface CurrencyAmounts { currency: string, grossCents: number, originalNetCents: number | null, originalTaxCents: number | null }

/**
 * An invoice in another currency can be entered before the bank has debited it. Until then its
 * euro amount is unknown: the euro fields are 0 and only the original amounts are filled. Every
 * place that adds up euros has to name these invoices instead of counting them as 0 €.
 */
export function euroPending(i: CurrencyAmounts): boolean {
  return i.currency !== 'EUR' && i.grossCents === 0 && originalGross(i) !== 0
}

/** The gross amount in the invoice's own currency. */
export const originalGross = (i: Pick<CurrencyAmounts, 'originalNetCents' | 'originalTaxCents'>) => (i.originalNetCents ?? 0) + (i.originalTaxCents ?? 0)

/** "23,80 USD" */
export const currencyText = (cents: number, currency: string) => `${decimal(cents / 100)}\u00a0${currency}`

/** The gross amount to show: in euros, or in the invoice's currency while the euros are unknown. */
export function incomingAmount(i: CurrencyAmounts, sign: 1 | -1 = 1): string {
  return euroPending(i) ? currencyText(sign * originalGross(i), i.currency) : euro(sign * i.grossCents)
}

/** An incoming invoice whose euro amount is unknown; cents in its currency, negative for a credit note. */
export interface PendingEuro { id: number, supplierName: string, number: string, issueDate: string, currency: string, cents: number }

/** The invoices whose euro amount is unknown, for the hint next to a sum in euros. */
export function pendingEuros(list: (CurrencyAmounts & { id: number, supplierName: string, number: string, issueDate: string, kind: string })[]): PendingEuro[] {
  return list.filter(euroPending).map(i => ({ id: i.id, supplierName: i.supplierName, number: i.number, issueDate: i.issueDate.slice(0, 10), currency: i.currency,
    cents: (i.kind === 'credit' ? -1 : 1) * originalGross(i) }))
}

/** Their sum per currency, e.g. "20,00 USD + 5,00 GBP"; empty for none. */
export function pendingText(list: Pick<PendingEuro, 'currency' | 'cents'>[]): string {
  const sums = new Map<string, number>()
  for (const p of list) sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.cents)
  return [...sums].map(([currency, cents]) => currencyText(cents, currency)).join(' + ')
}

/** One row of the project split in a form: a project id (or "none") and a share in percent. */
export interface ShareForm { projectId: string, share: string }

/** The form rows for stored shares; one empty row for none. */
export function shareForms(projects: { projectId: number, shareBp: number }[]): ShareForm[] {
  if (projects.length === 0) return [{ projectId: 'none', share: '' }]
  return projects.map(p => ({ projectId: String(p.projectId), share: projects.length === 1 ? '' : percentText(p.shareBp) }))
}

/** The rows as sent to the server: rows without a project are left out. */
export function sharesBody(rows: ShareForm[]): { projectId: string, share: string }[] {
  return rows.filter(r => r.projectId !== 'none' && r.projectId !== '').map(r => ({ projectId: r.projectId, share: r.share }))
}

/** Equal shares in basis points that add up to 100 %, e.g. 3 → 3334, 3333, 3333. */
export function equalShares(count: number): number[] {
  if (count <= 0) return []
  const base = Math.floor(10000 / count)
  return Array.from({ length: count }, (_, i) => base + (i < 10000 - base * count ? 1 : 0))
}

/** "1", "1,5", "0,25" from thousandths (like InvoicePdf::quantity()). */
export function quantity(milli: number): string {
  const whole = Math.floor(milli / 1000).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const fraction = (milli % 1000).toString().padStart(3, '0').replace(/0+$/, '')
  return fraction === '' ? whole : `${whole},${fraction}`
}

/** "1.234,50 €"; a no-break space keeps amount and sign together. */
export function euro(cents: number): string {
  return `${decimal(cents / 100)}\u00a0€`
}

/** Price as editable text without thousands separators: 49900 → "499,00". */
export function priceText(cents: number): string {
  return decimal(cents / 100).replaceAll('.', '')
}

/** Trims, replaces control characters and cuts to `max` characters; null if empty. */
export function cleanText(value: unknown, max: number, multiline = false): string | null {
  if (typeof value !== 'string') return null
  const cleaned = (multiline ? value.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]+/gu, ' ') : value.replace(/\p{C}+/gu, ' ')).trim()
  return cleaned === '' ? null : [...cleaned].slice(0, max).join('')
}

/** Validates a line; returns it or a German message naming the position. */
export function lineFromForm(form: Partial<LineForm>, position: number, smallBusiness: boolean): Line | string {
  const name = cleanText(form.name, 150)
  if (name === null) return `Position ${position}: Bitte eine Bezeichnung eingeben.`
  const quantityMilli = parseQuantity(form.quantity ?? '')
  if (quantityMilli === null) return `Position ${position}: Die Menge muss eine positive Zahl mit höchstens drei Nachkommastellen sein.`
  if (!(form.unit !== undefined && form.unit in UNITS)) return `Position ${position}: Unbekannte Einheit.`
  const unitPriceCents = parseAmount(form.price ?? '')
  if (unitPriceCents === null) return `Position ${position}: Der Preis muss ein Betrag wie 49,90 sein.`
  const vatRate = Number(form.vatRate)
  if (!(VAT_RATES as readonly number[]).includes(vatRate)) return `Position ${position}: Unbekannter Steuersatz.`
  if (smallBusiness && vatRate !== 0) return `Position ${position}: Als Kleinunternehmer darfst du keine Umsatzsteuer ausweisen (§ 19 UStG).`
  const discountBp = parsePercent(form.discount ?? '')
  if (discountBp === null) return `Position ${position}: Der Rabatt muss ein Prozentsatz zwischen 0 und 100 sein, z. B. 10 oder 12,5.`
  const fromText = (form.periodFrom ?? '').trim()
  const toText = (form.periodTo ?? '').trim()
  const periodFrom = fromText === '' ? null : isoDate(fromText)
  const periodTo = toText === '' ? null : isoDate(toText)
  if ((fromText !== '' && periodFrom === null) || (toText !== '' && periodTo === null)) return `Position ${position}: Der Leistungszeitraum ist kein gültiges Datum.`
  if ((periodFrom === null) !== (periodTo === null)) return `Position ${position}: Bitte Beginn und Ende des Leistungszeitraums angeben (oder beide leer lassen).`
  if (periodFrom !== null && periodTo !== null && periodTo < periodFrom) return `Position ${position}: Der Leistungszeitraum endet vor seinem Beginn.`
  return { name, description: cleanText(form.description, 500, true), quantityMilli, unit: form.unit, unitPriceCents, vatRate, discountBp, discountReason: discountReasonOf(form.discountReason, discountBp), periodFrom, periodTo }
}

/**
 * The stored reason of a discount: cleaned, at most 100 characters, and null when there is no
 * discount, so that a reason left over from an earlier discount never shows up on a document.
 */
export function discountReasonOf(value: unknown, discountBp: number): string | null {
  return discountBp > 0 ? cleanText(value, 100) : null
}

/** All lines of a document; at least one, at most 100. */
export function linesFromForm(forms: unknown, smallBusiness: boolean): Line[] | string {
  if (!Array.isArray(forms) || forms.length === 0) return 'Bitte mindestens eine Position erfassen.'
  if (forms.length > 100) return 'Höchstens 100 Positionen.'
  const lines: Line[] = []
  for (const [i, form] of forms.entries()) {
    const line = lineFromForm((form ?? {}) as Partial<LineForm>, i + 1, smallBusiness)
    if (typeof line === 'string') return line
    lines.push(line)
  }
  return lines
}

export function lineToForm(line: Line): LineForm {
  return {
    name: line.name, description: line.description ?? '', quantity: quantity(line.quantityMilli),
    unit: line.unit, price: priceText(line.unitPriceCents), vatRate: line.vatRate, discount: percentText(line.discountBp),
    discountReason: line.discountReason ?? '', periodFrom: line.periodFrom ?? '', periodTo: line.periodTo ?? '',
  }
}

/** ISO 13616 check of an IBAN (mod 97), spaces ignored. */
export function isValidIban(input: string): boolean {
  const iban = input.replaceAll(' ', '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false
  const digits = [...iban.slice(4) + iban.slice(0, 4)].map(c => (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
  let rest = 0
  for (let i = 0; i < digits.length; i += 7) rest = Number(String(rest) + digits.slice(i, i + 7)) % 97
  return rest === 1
}

/** "DE89 3704 0044 0532 0130 00". */
export function ibanText(iban: string): string {
  return iban.replaceAll(' ', '').toUpperCase().replace(/(.{4})/g, '$1 ').trim()
}

/** Format of an EU VAT id such as DE463748776 (format only; whether it is registered is checked by the BZSt). */
export function isVatId(value: string): boolean {
  return /^[A-Z]{2}[A-Z0-9]{2,13}$/.test(value)
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

export function isEmail(value: string): boolean {
  return EMAIL.test(value)
}

/** 'YYYY-MM-DD' if the text is a real calendar date, else null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : value
}

/** A date plus days, both 'YYYY-MM-DD'. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** A date plus months, keeping the day where possible (31.01. + 1 → 28./29.02.). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const target = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(d, last))
  return target.toISOString().slice(0, 10)
}

/** '2026-11-27' → '27.11.2026'; '–' if empty. */
export function day(value: string | null | undefined): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return '–'
  return `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`
}

/** Today in the cockpit's time zone as 'YYYY-MM-DD'. */
export function today(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Document numbers: R-2026-0001 (invoices), A-2026-0001 (quotes), AB-2026-0001 (order confirmations), AU-2027-0001 (orders without a quote, see signatures). */
export const NUMBER_PREFIX: Record<string, string> = { invoice: 'R', quote: 'A', order: 'AB', job: 'AU' }

export function documentNumber(kind: string, year: number, value: number): string {
  return `${NUMBER_PREFIX[kind] ?? kind}-${year}-${String(value).padStart(4, '0')}`
}

/** Days between two dates (b − a), both 'YYYY-MM-DD'. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * Where an invoice stands. A cancellation (381) and the invoice it cancels are both
 * settled; anything else is paid once payments and Rechnungskorrekturen cover the gross amount.
 */
export function invoiceState(invoice: { status: string, type: string, grossCents: number, paidCents: number, creditedCents?: number, skontoPaidCents?: number, correction?: boolean, retracted?: boolean,
  dueDate: string | null, cancelled: boolean }, todayDate: string): 'draft' | 'open' | 'overdue' | 'paid' | 'cancelled' | 'cancellation' | 'correction' | 'retracted' {
  if (invoice.status === 'draft') return 'draft'
  if (invoice.retracted === true) return 'retracted'
  if (invoice.type === '381') return invoice.correction === true ? 'correction' : 'cancellation'
  if (invoice.cancelled) return 'cancelled'
  if (openAmount(invoice) === 0) return 'paid'
  return invoice.dueDate !== null && invoice.dueDate < todayDate ? 'overdue' : 'open'
}

/** What the customer still owes: gross minus payments, deducted Skonto and Rechnungskorrekturen; never below 0. */
export function openAmount(invoice: { grossCents: number, paidCents: number, creditedCents?: number, skontoPaidCents?: number }): number {
  return Math.max(0, invoice.grossCents - invoice.paidCents - (invoice.skontoPaidCents ?? 0) - (invoice.creditedCents ?? 0))
}

export const INVOICE_STATES: Record<string, { label: string, tone: 'neutral' | 'info' | 'warning' | 'success' | 'error' }> = {
  draft: { label: 'Entwurf', tone: 'neutral' },
  open: { label: 'Offen', tone: 'info' },
  overdue: { label: 'Überfällig', tone: 'error' },
  paid: { label: 'Bezahlt', tone: 'success' },
  cancelled: { label: 'Storniert', tone: 'neutral' },
  cancellation: { label: 'Stornorechnung', tone: 'neutral' },
  correction: { label: 'Rechnungskorrektur', tone: 'neutral' },
  retracted: { label: 'Zurückgezogen', tone: 'neutral' },
}

/** Dunning levels: a friendly reminder first, then two reminders (no fees, no interest). */
/**
 * Kinds of documents sent by e-mail, each with its own optional sender (the settings
 * field) that falls back to the general sender when empty.
 */
export const MAIL_SENDERS = [
  { kind: 'invoice', field: 'mailFromInvoice', label: 'Rechnungen' },
  { kind: 'cancellation', field: 'mailFromCancellation', label: 'Stornorechnungen' },
  { kind: 'reminder', field: 'mailFromReminder', label: 'Zahlungserinnerungen und Mahnungen' },
  { kind: 'quote', field: 'mailFromQuote', label: 'Angebote' },
  { kind: 'order', field: 'mailFromOrder', label: 'Auftragsbestätigungen' },
] as const

export type MailKind = typeof MAIL_SENDERS[number]['kind']
export type MailSenderField = typeof MAIL_SENDERS[number]['field']

/** The From address for a kind of document: its own sender, else the general one. */
export function senderFor(settings: { mailFrom: string | null } & Record<MailSenderField, string | null>, kind: MailKind): string | null {
  const own = MAIL_SENDERS.find(s => s.kind === kind)!.field
  return settings[own] ?? settings.mailFrom
}

/**
 * Kinds of documents that can have their own e-mail text (the settings field, one per
 * language); empty uses the general text of that language. Reminders are missing on
 * purpose: their text is generated from the overdue invoice (reminderText).
 */
export const MAIL_TEXTS = [
  { kind: 'invoice', field: 'mailTextInvoice', fieldEn: 'mailTextInvoiceEn', label: 'Rechnungen' },
  { kind: 'cancellation', field: 'mailTextCancellation', fieldEn: 'mailTextCancellationEn', label: 'Stornorechnungen und Rechnungskorrekturen' },
  { kind: 'quote', field: 'mailTextQuote', fieldEn: 'mailTextQuoteEn', label: 'Angebote' },
  { kind: 'order', field: 'mailTextOrder', fieldEn: 'mailTextOrderEn', label: 'Auftragsbestätigungen' },
] as const

export type MailTextKind = typeof MAIL_TEXTS[number]['kind']
/** Every stored mail text: the general ones (mailText, mailTextEn) and those per kind and language. */
export type MailTextField = 'mailText' | 'mailTextEn' | typeof MAIL_TEXTS[number]['field'] | typeof MAIL_TEXTS[number]['fieldEn']

/** All of them, for reading and saving the settings. */
export const MAIL_TEXT_FIELDS: MailTextField[] = ['mailText', 'mailTextEn', ...MAIL_TEXTS.flatMap(t => [t.field, t.fieldEn])]

/** The settings field of a text: the German one, or its English twin ending in "En". */
export function mailTextField(kind: MailTextKind | 'general', language: Language): MailTextField {
  const entry = MAIL_TEXTS.find(t => t.kind === kind)
  if (entry === undefined) return language === 'en' ? 'mailTextEn' : 'mailText'
  return language === 'en' ? entry.fieldEn : entry.field
}

/** The template for a kind of document in a language: its own text, else the general one (null: the default text). */
export function textFor(settings: Partial<Record<MailTextField, string | null>> | null, kind: MailTextKind, language: Language = 'de'): string | null {
  if (settings === null) return null
  return settings[mailTextField(kind, language)] ?? settings[mailTextField('general', language)] ?? null
}

/** Dunning levels as shown in the cockpit (German); the customer's language is in REMINDER_TITLES. */
export const REMINDER_LEVELS: Record<number, string> = REMINDER_TITLES.de

/** Days the customer gets after a reminder. */
export const REMINDER_DAYS = 10

/**
 * Text of a reminder e-mail (formal "Sie" towards customers in German). The box with amount,
 * deadline and bank details and the signature are placeholders, filled by
 * server/lib/erp/documentMail.ts.
 */
export function reminderText(r: { level: number, number: string, issueDate: string, dueDate: string, newDueDate: string, person?: PersonName | null }, language: Language = 'de'): string {
  const d = (date: string) => dateIn(language, date)
  if (language === 'en') {
    const opening = r.level === 1
      ? `This may have escaped your attention: our invoice ${r.number} of ${d(r.issueDate)} was due on ${d(r.dueDate)}, and we have not yet received your payment.`
      : `Despite our ${r.level === 2 ? 'payment reminder' : 'first reminder'}, we have not yet received payment of our invoice ${r.number} of ${d(r.issueDate)} (due on ${d(r.dueDate)}).`
    return [
      greeting('en', r.person ?? null),
      opening,
      '{uebersicht}',
      `Please transfer the outstanding amount by ${d(r.newDueDate)}, quoting the invoice number. The invoice is attached to this e-mail once more.`,
      'If your payment has crossed with this message, please disregard it. If you have any questions, simply reply to this e-mail.',
      'Kind regards',
      '{signatur}',
    ].join('\n\n')
  }
  const opening = r.level === 1
    ? `sicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung ${r.number} vom ${d(r.issueDate)} war am ${d(r.dueDate)} fällig, ein Zahlungseingang ist bei uns bisher nicht verzeichnet.`
    : `leider konnten wir zu unserer Rechnung ${r.number} vom ${d(r.issueDate)} (fällig am ${d(r.dueDate)}) trotz ${r.level === 2 ? 'unserer Zahlungserinnerung' : 'unserer Mahnung'} noch keinen Zahlungseingang feststellen.`
  return [
    greeting('de', r.person ?? null),
    opening,
    '{uebersicht}',
    `Bitte überweisen Sie den offenen Betrag bis zum ${d(r.newDueDate)} unter Angabe der Rechnungsnummer. Die Rechnung hängt dieser E-Mail noch einmal an.`,
    'Sollte sich Ihre Zahlung mit diesem Schreiben überschnitten haben, betrachten Sie es bitte als gegenstandslos. Bei Fragen antworten Sie einfach auf diese E-Mail.',
    'Mit freundlichen Grüßen',
    '{signatur}',
  ].join('\n\n')
}

export const DEFAULT_MAIL_TEXT = DEFAULT_MAIL_TEXTS.de

/**
 * Fills {anrede}, {unser_dokument}, {dokument}, {nummer}, {betrag}, {faellig} and {absender}
 * into the mail text, in the language of the document: "unsere Rechnung … 135,00 €" or
 * "our invoice … €135.00". The placeholders keep their German names in both languages.
 * {anrede} is the opening line for the customer's person (see greeting()), e.g.
 * "Sehr geehrter Herr Müller," or "Sehr geehrte Damen und Herren,".
 */
export function mailText(template: string | null, values: { kind: DocumentKind, language: Language, number: string, grossCents: number, dueDate: string | null, sender: string, person?: PersonName | null }): string {
  const l = values.language
  const map: Record<string, string> = {
    anrede: greeting(l, values.person ?? null),
    unser_dokument: ourDocumentIn(l, values.kind), dokument: documentWord(l, values.kind), nummer: values.number, betrag: moneyIn(l, values.grossCents),
    faellig: dateIn(l, values.dueDate), absender: values.sender,
  }
  return (template ?? DEFAULT_MAIL_TEXTS[l]).replace(/\{(anrede|unser_dokument|dokument|nummer|betrag|faellig|absender)\}/g, (_, key: string) => map[key]!)
}

/** Billing period of a recurring invoice: from the date to the day before the next one. */
export function period(from: string, months: number): { from: string, to: string } {
  return { from, to: addDays(addMonths(from, months), -1) }
}

export const SUBSCRIPTION_INTERVALS: Record<number, string> = { 1: 'monatlich', 3: 'vierteljährlich', 6: 'halbjährlich', 12: 'jährlich' }

/** Categories of incoming invoices, for the evaluation (no bookkeeping accounts). */
export const INCOMING_CATEGORIES: Record<string, string> = {
  hosting: 'Hosting und Server',
  software: 'Software und Lizenzen',
  hardware: 'Hardware',
  services: 'Fremdleistungen',
  telecom: 'Telefon und Internet',
  office: 'Büro',
  travel: 'Reisen',
  training: 'Fortbildung',
  other: 'Sonstiges',
}

export const QUOTE_STATES: Record<string, string> = { draft: 'Entwurf', sent: 'Ausgestellt', accepted: 'Angenommen', rejected: 'Abgelehnt' }
export const ORDER_STATES: Record<string, string> = { draft: 'Entwurf', sent: 'Bestätigt', invoiced: 'Abgerechnet' }

/** Days a quote stays valid unless changed. */
export const QUOTE_VALID_DAYS = 30

/**
 * One CSV row with semicolons, as German Excel expects. Text that a spreadsheet would
 * run as a formula (=, +, -, @ at the start, except plain numbers) gets a leading
 * apostrophe, the usual guard against CSV injection.
 */
export function csvRow(values: (string | number | null)[]): string {
  return values.map((v) => {
    let text = v === null ? '' : String(v)
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(,\d+)?$/.test(text)) text = `'${text}`
    return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }).join(';')
}

/** Cents as "1234,50" for CSV (no thousands separator, no currency sign). */
export function csvAmount(cents: number): string {
  return (cents < 0 ? '-' : '') + priceText(Math.abs(cents))
}
