// The Einnahmenüberschussrechnung (EÜR): the profit of a year as income minus expenses, counted on
// the day the money moved (§ 4 Abs. 3, § 11 EStG), sorted into the lines of the official form
// "Anlage EÜR". Built for a small business (§ 19 UStG): its income goes to one line, its expenses
// count gross, because it deducts no input tax.
//
// Everything here is pure so that it can be unit-tested; server/lib/erp/euer.ts reads the database
// and calls it. Amounts are cents. German UI text.

import { parseAmount } from './costs'
import type { DepreciationTotals } from './assets'
import { kmText, type TripTotals } from './trips'

/** income and expense make up the profit; private lines (Entnahmen, Einlagen) are only reported. */
export type EuerSection = 'income' | 'expense' | 'private'

interface EuerLineDef {
  section: EuerSection
  label: string
  /** The number of the line on the form of 2026 (ERiC 45.2.6, Jahresdokumentation E77 2026). */
  line2026: number
  /** Filled by the asset list, so nothing can be typed in here. */
  computed?: true
}

/**
 * The lines of the form the ERP uses, by a key that stays the same when the numbers move.
 * Lines with a limited deduction (gifts, meals) are left out on purpose: they need the split into
 * a deductible and a non-deductible part, which the ERP does not know.
 */
export const EUER_LINES = {
  revenue: { section: 'income', label: 'Betriebseinnahmen als Kleinunternehmer', line2026: 12 },
  vatRefund: { section: 'income', label: 'Vom Finanzamt erstattete Umsatzsteuer', line2026: 18 },
  assetSale: { section: 'income', label: 'Verkauf oder Entnahme von Anlagen', line2026: 19, computed: true },
  privateUse: { section: 'income', label: 'Private Nutzung von Anlagen', line2026: 21, computed: true },

  goods: { section: 'expense', label: 'Waren und Material', line2026: 29 },
  services: { section: 'expense', label: 'Fremdleistungen', line2026: 30 },
  afaIntangible: { section: 'expense', label: 'Abschreibung auf Software und Rechte', line2026: 33, computed: true },
  afaTangible: { section: 'expense', label: 'Abschreibung auf bewegliche Anlagen', line2026: 34, computed: true },
  gwg: { section: 'expense', label: 'Geringwertige Wirtschaftsgüter', line2026: 37, computed: true },
  pool: { section: 'expense', label: 'Auflösung Sammelposten', line2026: 38, computed: true },
  bookValue: { section: 'expense', label: 'Restbuchwerte abgegangener Anlagen', line2026: 39, computed: true },
  rent: { section: 'expense', label: 'Miete für Geschäftsräume', line2026: 40 },
  telecom: { section: 'expense', label: 'Telekommunikation (Telefon, Internet)', line2026: 44 },
  travel: { section: 'expense', label: 'Übernachtung und Reisenebenkosten', line2026: 45 },
  training: { section: 'expense', label: 'Fortbildung', line2026: 46 },
  advice: { section: 'expense', label: 'Rechts- und Steuerberatung, Buchführung', line2026: 47 },
  leasing: { section: 'expense', label: 'Miete und Leasing beweglicher Dinge (ohne Kfz)', line2026: 48 },
  repair: { section: 'expense', label: 'Instandhaltung und Reparatur (ohne Gebäude und Kfz)', line2026: 49 },
  fees: { section: 'expense', label: 'Beiträge, Gebühren, Abgaben, Versicherungen', line2026: 50 },
  it: { section: 'expense', label: 'Laufende EDV-Kosten', line2026: 51 },
  supplies: { section: 'expense', label: 'Arbeitsmittel (Bürobedarf, Porto, Fachliteratur)', line2026: 52 },
  shipping: { section: 'expense', label: 'Verpackung und Transport', line2026: 54 },
  advertising: { section: 'expense', label: 'Werbung', line2026: 55 },
  vatPaid: { section: 'expense', label: 'An das Finanzamt gezahlte Umsatzsteuer', line2026: 59 },
  other: { section: 'expense', label: 'Übrige Betriebsausgaben', line2026: 61 },
  mealAllowance: { section: 'expense', label: 'Verpflegungspauschalen auf Reisen', line2026: 65 },
  homeOffice: { section: 'expense', label: 'Tagespauschale Homeoffice', line2026: 67 },
  transport: { section: 'expense', label: 'Fahrten mit Bahn, Bus, Flug, Taxi', line2026: 71 },
  privateCar: { section: 'expense', label: 'Fahrten mit dem privaten Auto', line2026: 72 },

  withdrawals: { section: 'private', label: 'Entnahmen', line2026: 107 },
  deposits: { section: 'private', label: 'Einlagen', line2026: 108 },
} as const satisfies Record<string, EuerLineDef>

export type EuerLine = keyof typeof EUER_LINES
export const EUER_LINE_KEYS = Object.keys(EUER_LINES) as EuerLine[]
export const isEuerLine = (value: unknown): value is EuerLine => typeof value === 'string' && Object.hasOwn(EUER_LINES, value)
const def = (key: EuerLine): EuerLineDef => EUER_LINES[key]

/** The form whose line numbers EUER_LINES holds; for other years the page says so. */
export const EUER_FORM_YEAR = 2026

/** The lines an incoming invoice can belong to: expenses, but not what other parts of the ERP fill. */
export const EUER_INVOICE_LINES: EuerLine[] = EUER_LINE_KEYS.filter(k => def(k).section === 'expense' && !def(k).computed
  && !['vatPaid', 'mealAllowance', 'homeOffice', 'privateCar'].includes(k))
/** The lines an entry by hand can belong to: all but the ones the asset list fills. */
export const EUER_ENTRY_LINES: EuerLine[] = EUER_LINE_KEYS.filter(k => !def(k).computed)

/** The line a category stands for, unless the invoice names another one. */
const CATEGORY_LINES: Record<string, EuerLine> = {
  hosting: 'it', software: 'it', hardware: 'supplies', services: 'services', telecom: 'telecom', office: 'supplies', travel: 'travel', training: 'training', other: 'other',
}
export const euerLineOf = (category: string, chosen: string | null): EuerLine => isEuerLine(chosen) ? chosen : CATEGORY_LINES[category] ?? 'other'

/** At most 6 € a day and 1.260 € a year (§ 4 Abs. 5 Satz 1 Nr. 6c EStG). */
export const HOME_OFFICE_LIMIT = 126_000

/** An incoming invoice or credit note paid in the year. */
export interface EuerInvoice {
  id: number
  supplierName: string
  number: string
  /** What was bought, if said. */
  description: string | null
  kind: string // 'invoice' or 'credit'
  category: string
  euerLine: string | null
  paidOn: string
  /** What left (or, for a credit note, reached) the account; always positive. */
  paidCents: number
  /** The part that stands in the asset list and is written off there (yearDepreciation().capitalized). */
  capitalizedCents: number
  paidFrom: 'business' | 'private' | null
}

export interface EuerVatPayment { period: string, paidOn: string, amountCents: number, paidFrom: 'business' | 'private' }
export interface EuerEntry { id: number, year: number, line: EuerLine, label: string, amountCents: number }

export interface EuerInput {
  year: number
  /** Payments of customers in the year. */
  receivedCents: number
  invoices: EuerInvoice[]
  /** Payments made in the year or in the first days of the next one (see vatExpenseYear). */
  vatPayments: EuerVatPayment[]
  depreciation: DepreciationTotals
  /** Assets brought in from private property in the year, and assets withdrawn to it. */
  contributedCents: number
  withdrawnCents: number
  /** Business trips with the private car in the year (page "Fahrten"). */
  trips?: TripTotals
  entries: EuerEntry[]
}

/** One source of a line's sum; `detail` says what was bought, `to` leads to the record, `entryId` marks what was typed in by hand. */
export interface EuerItem { label: string, detail: string | null, cents: number, to: string | null, entryId: number | null }
export interface EuerRow { key: EuerLine, line: number, section: EuerSection, label: string, cents: number, items: EuerItem[] }
export interface EuerResult { rows: EuerRow[], incomeCents: number, expenseCents: number, profitCents: number, withdrawalsCents: number, depositsCents: number }

/**
 * The year a VAT payment counts as an expense. Advance VAT payments recur regularly, so December's
 * tax counts for the old year when it is paid by 10 January (§ 11 Abs. 2 Satz 2 EStG). That holds
 * too when the 10th is a weekend and the tax office would accept the money later; but only money
 * paid by the 10th counts (BFH 27.06.2018, X R 44/16). Late payments for other months are not due
 * in those days, so they count when paid.
 */
export function vatExpenseYear(p: { period: string, paidOn: string }): number {
  const paidYear = Number(p.paidOn.slice(0, 4))
  return p.period === `${paidYear - 1}-12` && p.paidOn <= `${paidYear}-01-10` ? paidYear - 1 : paidYear
}

/** Sorts everything of the year into the form's lines and sums it up. */
export function computeEuer(input: EuerInput): EuerResult {
  const items = new Map<EuerLine, EuerItem[]>()
  const add = (key: EuerLine, label: string, cents: number, to: string | null = null, entryId: number | null = null, detail: string | null = null) => {
    if (cents !== 0 || entryId !== null) items.set(key, [...(items.get(key) ?? []), { label, detail, cents, to, entryId }])
  }

  add('revenue', 'Zahlungseingänge zu deinen Rechnungen', input.receivedCents, '/erp/reports')
  for (const i of input.invoices) {
    const sign = i.kind === 'credit' ? -1 : 1
    const name = `${i.supplierName} · ${i.number}`
    const to = `/erp/incoming-invoice?id=${i.id}`
    // The part in the asset list is written off there and must not count twice.
    add(euerLineOf(i.category, i.euerLine), name, sign * i.paidCents - i.capitalizedCents, to, null, i.description)
    // Paid with private money: a deposit. A refund that went to the private account: a withdrawal.
    // The whole amount counts, also for an asset: private money bought it either way.
    if (i.paidFrom === 'private') add(i.kind === 'credit' ? 'withdrawals' : 'deposits', i.kind === 'credit' ? `Erstattung aufs Privatkonto: ${name}` : name, i.paidCents, to, null, i.description)
  }
  for (const p of input.vatPayments) {
    const label = `Umsatzsteuer ${p.period.slice(5, 7)}/${p.period.slice(0, 4)}`
    const to = `/erp/vat?year=${p.period.slice(0, 4)}`
    if (vatExpenseYear(p) === input.year) add('vatPaid', label, p.amountCents, to)
    // The deposit happened on the day the private money moved, whatever year the expense counts for.
    if (p.paidFrom === 'private' && p.paidOn.startsWith(`${input.year}-`)) add('deposits', label, p.amountCents, to)
  }
  const d = input.depreciation
  const assets = `/erp/assets?year=${input.year}`
  add('assetSale', 'Aus den Anlagen', d.proceedsCents, assets)
  add('privateUse', 'Aus den Anlagen', d.privateUseCents, assets)
  add('afaTangible', 'Aus den Anlagen', d.tangibleCents, assets)
  add('afaIntangible', 'Aus den Anlagen', d.intangibleCents, assets)
  add('gwg', 'Aus den Anlagen', d.gwgCents, assets)
  add('pool', 'Aus den Anlagen', d.poolCents, assets)
  add('bookValue', 'Aus den Anlagen', d.disposalBookCents, assets)
  add('deposits', 'Eingelegte Anlagen aus Privatbesitz', input.contributedCents, assets)
  add('withdrawals', 'Entnommene Anlagen', input.withdrawnCents, assets)
  add('withdrawals', 'Private Nutzung von Anlagen', d.privateUseCents, assets)
  if (input.trips !== undefined && input.trips.count > 0) {
    // Like an entry by hand below: the use of the private car is brought in (Nutzungseinlage).
    const label = `${input.trips.count === 1 ? '1 Fahrt' : `${input.trips.count} Fahrten`}, ${kmText(input.trips.metres)}`
    const to = `/erp/trips?year=${input.year}`
    add('privateCar', label, input.trips.amountCents, to)
    add('deposits', `${label} (Nutzungseinlage)`, input.trips.amountCents, to)
  }
  for (const e of input.entries) {
    add(e.line, e.label, e.amountCents, null, e.id)
    // The form counts trips with the private car as a contribution of its use (Nutzungseinlage).
    if (e.line === 'privateCar') add('deposits', `${e.label} (Nutzungseinlage)`, e.amountCents)
  }

  const rows = EUER_LINE_KEYS.filter(key => items.has(key) || def(key).section === 'private' || key === 'revenue').map((key): EuerRow => {
    const own = items.get(key) ?? []
    return { key, line: def(key).line2026, section: def(key).section, label: def(key).label, cents: own.reduce((s, i) => s + i.cents, 0), items: own }
  })
  const sum = (section: EuerSection) => rows.filter(r => r.section === section).reduce((s, r) => s + r.cents, 0)
  const of = (key: EuerLine) => rows.find(r => r.key === key)?.cents ?? 0
  return {
    rows, incomeCents: sum('income'), expenseCents: sum('expense'), profitCents: sum('income') - sum('expense'),
    withdrawalsCents: of('withdrawals'), depositsCents: of('deposits'),
  }
}

export type EuerEntryInput = Omit<EuerEntry, 'id'>

/** Checks an entry by hand as typed on the page or sent by Claude; a German message if it is wrong. */
export function euerEntryFromInput(body: Record<string, unknown>, currentYear: number): EuerEntryInput | string {
  const year = Number(body.year)
  if (!Number.isInteger(year) || year < 2000 || year > currentYear + 1) return 'Ungültiges Jahr.'
  const line = body.line
  if (!isEuerLine(line) || !EUER_ENTRY_LINES.includes(line)) return 'Bitte eine Zeile wählen.'
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  if (label === '' || label.length > 150) return 'Bitte eine Bezeichnung eintragen (höchstens 150 Zeichen).'
  const text = typeof body.amount === 'string' ? body.amount.trim() : ''
  const negative = /^[-−]/u.test(text)
  const cents = parseAmount(text.replace(/^[-−]\s*/u, ''))
  if (cents === null || cents === 0) return 'Bitte einen Betrag eintragen, z. B. 120,00. Ein Minus davor zieht ihn ab.'
  return { year, line, label, amountCents: negative ? -cents : cents }
}
