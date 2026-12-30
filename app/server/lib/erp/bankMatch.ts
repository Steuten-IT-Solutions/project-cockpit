import type { BankIncomeCandidate } from '#shared/types/erp'
import { addDays, type CurrencyAmounts, daysBetween, euroPending } from '#shared/lib/erp'

// Which incoming invoice a booking on the bank statement paid. Pure, so it is unit tested.
// Nothing is assigned here: the page shows the best candidate as a suggestion and the user
// confirms it, because a wrong assignment would mark the wrong invoice as paid.
//
// Points for each hint (more points, more certain):
//   the invoice number appears in the Verwendungszweck  50
//   the amount is exactly the invoice amount            40
//   the account or creditor id is known for the supplier 35
//   the supplier's name appears in the booking          20
//   the amount is close (bank fee, exchange rate)       10
//   the booking lies far outside the invoice's dates   -30
// A suggestion needs MIN_SCORE and either the exact amount or the invoice number, and must be
// clearly ahead of the next candidate; otherwise the user picks from the list.

export interface MatchBooking {
  id: number
  amountCents: number
  bookingDate: string
  counterpartyName: string | null
  counterpartyIban: string | null
  creditorId: string | null
  purpose: string | null
  bookingText: string | null
}

export interface MatchInvoice extends CurrencyAmounts {
  id: number
  supplierId: number
  supplierName: string
  /** 'invoice' is paid by a debit, 'credit' (refund) comes back as a credit. */
  kind: string
  number: string
  issueDate: string
  dueDate: string | null
  iban: string | null
}

/** What is known about how a supplier collects: from its master data and earlier assignments. */
export interface SupplierHints { ibans: string[], creditorIds: string[] }

export interface Candidate { invoiceId: number, score: number, reasons: string[] }

/** Reason given for an invoice in another currency whose euro amount is unknown; scores nothing. */
const UNKNOWN_EURO = 'Euro-Betrag noch offen'

export const MIN_SCORE = 60
/** How far ahead of the second candidate the best must be to be suggested. */
const LEAD = 15

/** Upper case letters and digits only: "RE-2026/0012" → "RE20260012". */
const compact = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Words that say nothing about who a company is. */
const LEGAL_FORMS = new Set(['GMBH', 'MBH', 'CO', 'KG', 'AG', 'SE', 'UG', 'OHG', 'GBR', 'EK', 'EV', 'INC', 'LTD', 'LLC', 'LIMITED', 'CORP', 'CORPORATION',
  'COMPANY', 'BV', 'NV', 'SARL', 'SAS', 'SRL', 'SPA', 'PLC', 'THE', 'UND', 'AND', 'DEUTSCHLAND', 'GERMANY', 'EUROPE', 'HAFTUNGSBESCHRAENKT', 'SERVICES', 'SERVICE'])

/** The words of a supplier name worth looking for: at least 3 letters, no legal form. */
export function nameWords(name: string): string[] {
  const plain = name.toUpperCase().replace(/Ä/g, 'AE').replace(/Ö/g, 'OE').replace(/Ü/g, 'UE').replace(/ß/g, 'SS')
    .normalize('NFD').replace(/\p{M}/gu, '')
  return [...new Set(plain.split(/[^A-Z0-9]+/).filter(w => w.length >= 3 && !LEGAL_FORMS.has(w)))]
}

function mentionsName(booking: MatchBooking, supplierName: string): boolean {
  const words = nameWords(supplierName)
  if (words.length === 0) return false
  const haystack = ` ${nameWords([booking.counterpartyName, booking.purpose, booking.bookingText].filter(v => v !== null).join(' ')).join(' ')} `
  return words.some(w => haystack.includes(` ${w} `))
}

/** Whether the invoice number stands in the purpose; numbers shorter than 4 characters are too vague. */
function mentionsNumber(booking: MatchBooking, number: string): boolean {
  const n = compact(number)
  return n.length >= 4 && booking.purpose !== null && compact(booking.purpose).includes(n)
}

/** The candidates for one booking, best first; only invoices of the fitting kind. */
export function candidates(booking: MatchBooking, invoices: MatchInvoice[], hints: Map<number, SupplierHints>): Candidate[] {
  const kind = booking.amountCents < 0 ? 'invoice' : 'credit'
  const amount = Math.abs(booking.amountCents)
  const out: Candidate[] = []
  for (const invoice of invoices) {
    if (invoice.kind !== kind) continue
    let score = 0
    const reasons: string[] = []
    if (mentionsNumber(booking, invoice.number)) {
      score += 50
      reasons.push('Rechnungsnummer im Verwendungszweck')
    }
    // Without a known euro amount (another currency, not debited yet) the amount says nothing.
    if (euroPending(invoice)) reasons.push(UNKNOWN_EURO)
    else if (amount === invoice.grossCents) {
      score += 40
      reasons.push('gleicher Betrag')
    }
    else if (Math.abs(amount - invoice.grossCents) <= Math.max(300, Math.round(invoice.grossCents * 0.05))) {
      score += 10
      reasons.push('ähnlicher Betrag')
    }
    const known = hints.get(invoice.supplierId)
    const accounts = new Set([...(known?.ibans ?? []), ...(invoice.iban !== null ? [invoice.iban] : [])])
    if ((booking.counterpartyIban !== null && accounts.has(booking.counterpartyIban))
      || (booking.creditorId !== null && (known?.creditorIds ?? []).includes(booking.creditorId))) {
      score += 35
      reasons.push('bekanntes Konto des Lieferanten')
    }
    if (mentionsName(booking, invoice.supplierName)) {
      score += 20
      reasons.push('Name des Lieferanten')
    }
    // Debits come after the invoice (some a few days before, e.g. card payments booked late).
    const earliest = addDays(invoice.issueDate, -10)
    const latest = addDays(invoice.dueDate !== null && invoice.dueDate > invoice.issueDate ? invoice.dueDate : invoice.issueDate, 60)
    if (booking.bookingDate < earliest || booking.bookingDate > latest) score -= 30
    if (score > 0) out.push({ invoiceId: invoice.id, score, reasons })
  }
  return out.sort((a, b) => b.score - a.score || a.invoiceId - b.invoiceId)
}

/**
 * Whether a private booking may be shown for this candidate; everything else is the user's private
 * business. Normally only the exact amount or the invoice number counts. An invoice in another
 * currency without its euro amount has no amount to compare, so there the supplier's name or
 * account near the invoice date is enough to offer it (never as a suggestion).
 */
export function showForPrivate(c: Candidate): boolean {
  if (c.reasons.includes('gleicher Betrag') || c.reasons.includes('Rechnungsnummer im Verwendungszweck')) return true
  return c.score >= 20 && c.reasons.some(r => r.startsWith(UNKNOWN_EURO))
}

/** Whether a candidate is safe enough to be offered as "Passt zu". */
function convincing(c: Candidate, next: Candidate | undefined): boolean {
  const firm = ['gleicher Betrag', WITH_SKONTO, 'Rechnungsnummer im Verwendungszweck'].some(r => c.reasons.includes(r))
  return c.score >= MIN_SCORE && firm && (next === undefined || c.score - next.score >= LEAD)
}

/**
 * Suggestions for many bookings at once. An invoice is suggested for one booking only: the
 * bookings are served in the order of their best score, so the surest pair wins.
 */
export function suggest(bookings: MatchBooking[], invoices: MatchInvoice[], hints: Map<number, SupplierHints>): Map<number, { suggestion: Candidate | null, candidates: Candidate[] }> {
  return pick(bookings.map(b => ({ booking: b, list: candidates(b, invoices, hints) })))
}

/** The suggestions out of the candidates of each booking, the surest pair first. */
function pick<T extends Candidate>(all: { booking: MatchBooking, list: T[] }[]): Map<number, { suggestion: T | null, candidates: T[] }> {
  const result = new Map(all.map(a => [a.booking.id, { suggestion: null as T | null, candidates: a.list }]))
  const taken = new Set<number>()
  const order = [...all].sort((a, b) => (b.list[0]?.score ?? 0) - (a.list[0]?.score ?? 0) || a.booking.id - b.booking.id)
  for (const { booking, list } of order) {
    const free = list.filter(c => !taken.has(c.invoiceId))
    const best = free[0]
    if (best !== undefined && convincing(best, free[1])) {
      result.get(booking.id)!.suggestion = best
      taken.add(best.invoiceId)
    }
  }
  return result
}

// ---- Money coming in: which outgoing invoice a customer paid -------------------------------

const WITH_SKONTO = 'Betrag abzüglich Skonto'

/** An outgoing invoice that is still (partly) open, or has a payment entered by hand to link. */
export interface MatchOutgoing {
  id: number
  number: string
  customerId: number
  customerName: string
  issueDate: string
  /** Still to be paid; 0 when a payment entered by hand already covers it. */
  openCents: number
  /** Skonto the customer may still deduct; 0 = none offered or already used. */
  skontoCents: number
  /** Payments entered by hand that no booking is assigned to yet. */
  handPayments: { id: number, paidOn: string, amountCents: number }[]
}

/** How many days a payment entered by hand may lie from the booking to be the same money. */
const SAME_PAYMENT_DAYS = 10

/**
 * The payment entered by hand that a credit is, so it is not counted twice as income. On an
 * invoice that is already settled any payment of that amount counts; on an open one only a
 * near one, as a customer may pay two equal instalments.
 */
export function handPayment(invoice: Pick<MatchOutgoing, 'openCents' | 'handPayments'>, booking: { amountCents: number, bookingDate: string }): number | null {
  const near = invoice.handPayments
    .map(p => ({ ...p, days: Math.abs(daysBetween(p.paidOn, booking.bookingDate)) }))
    .filter(p => p.amountCents === booking.amountCents && (invoice.openCents === 0 || p.days <= SAME_PAYMENT_DAYS))
    .sort((a, b) => a.days - b.days || a.id - b.id)
  return near[0]?.id ?? null
}

/** The Skonto a customer deducted: exactly what the invoice offers and the payment is short of. */
export function deductedSkonto(invoice: Pick<MatchOutgoing, 'openCents' | 'skontoCents'>, amountCents: number): number {
  return invoice.skontoCents > 0 && amountCents + invoice.skontoCents === invoice.openCents ? invoice.skontoCents : 0
}

/** The outgoing invoices one credit may have paid, best first; the same points as for debits. */
export function incomeCandidates(booking: MatchBooking, invoices: MatchOutgoing[], accounts: Map<number, string[]>): BankIncomeCandidate[] {
  if (booking.amountCents <= 0) return []
  const out: BankIncomeCandidate[] = []
  for (const invoice of invoices) {
    const byHand = handPayment(invoice, booking) !== null
    if (invoice.openCents === 0 && !byHand) continue
    const skontoCents = byHand ? 0 : deductedSkonto(invoice, booking.amountCents)
    let score = 0
    const reasons: string[] = []
    if (mentionsNumber(booking, invoice.number)) {
      score += 50
      reasons.push('Rechnungsnummer im Verwendungszweck')
    }
    if (byHand || booking.amountCents === invoice.openCents) {
      score += 40
      reasons.push('gleicher Betrag')
    }
    else if (skontoCents > 0) {
      score += 40
      reasons.push(WITH_SKONTO)
    }
    if (booking.counterpartyIban !== null && (accounts.get(invoice.customerId) ?? []).includes(booking.counterpartyIban)) {
      score += 35
      reasons.push('bekanntes Konto des Kunden')
    }
    if (mentionsName(booking, invoice.customerName)) {
      score += 20
      reasons.push('Name des Kunden')
    }
    // Money for an invoice comes after it, however late.
    if (booking.bookingDate < invoice.issueDate) score -= 30
    if (byHand) reasons.push('Zahlung schon von Hand erfasst')
    if (score > 0) out.push({ invoiceId: invoice.id, score, reasons, skontoCents })
  }
  return out.sort((a, b) => b.score - a.score || a.invoiceId - b.invoiceId)
}

export function suggestIncome(bookings: MatchBooking[], invoices: MatchOutgoing[], accounts: Map<number, string[]>): Map<number, { suggestion: BankIncomeCandidate | null, candidates: BankIncomeCandidate[] }> {
  return pick(bookings.map(b => ({ booking: b, list: incomeCandidates(b, invoices, accounts) })))
}

/** Who the company is, to spot transfers between its own accounts. */
export interface OwnAccounts { ibans: string[], names: string[] }

export const OWN_TRANSFER_REASON = 'Umbuchung zwischen eigenen Konten (automatisch erkannt)'
export const TAX_OFFICE_REASON = 'Zahlung an das Finanzamt: Steuer, keine Eingangsrechnung (automatisch erkannt). Umsatzsteuer auf der Seite Umsatzsteuer als Zahlung eintragen.'

/** Payments to or from the tax office (Finanzamt, Bundeskasse, Landeshauptkasse). */
export function isTaxOffice(booking: Pick<MatchBooking, 'counterpartyName' | 'purpose'>): boolean {
  return [booking.counterpartyName, booking.purpose].some(v => v !== null && /\b(finanzamt|bundeskasse|landeshauptkasse|landesoberkasse|steuerkasse)\b/i.test(v))
}

/** Why a booking of the business account needs no invoice, or null if it may need one. */
export function noInvoiceReason(booking: Pick<MatchBooking, 'counterpartyName' | 'counterpartyIban' | 'purpose' | 'bookingText'>, own: OwnAccounts): string | null {
  if (isOwnTransfer(booking, own)) return OWN_TRANSFER_REASON
  if (isTaxOffice(booking)) return TAX_OFFICE_REASON
  return null
}

/**
 * Whether a booking only moves money between the owner's own accounts: into or out of a
 * savings pocket (e.g. Revolut's tax pocket), or from and to the owner's private account
 * (Einlage, Entnahme). Such bookings need no invoice; the import sets them aside, and the user
 * can open them again. Never an expense anyway: expenses come from incoming invoices only.
 */
export function isOwnTransfer(booking: Pick<MatchBooking, 'counterpartyName' | 'counterpartyIban' | 'purpose' | 'bookingText'>, own: OwnAccounts): boolean {
  if (booking.counterpartyIban !== null && own.ibans.includes(booking.counterpartyIban)) return true
  const name = booking.counterpartyName === null ? '' : nameWords(booking.counterpartyName).join(' ')
  if (name !== '' && own.names.some(n => nameWords(n).join(' ') === name)) return true
  return [booking.counterpartyName, booking.purpose, booking.bookingText].some(v => v !== null && /\b(pocket|tresor|vault|spartopf)\b/i.test(v))
}
