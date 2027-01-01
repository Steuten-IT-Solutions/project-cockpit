import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { openAmount } from '#shared/lib/erp'
import { skontoCents } from '#shared/lib/paymentTerms'
import type { BankCandidate, BankFile, BankIncomeCandidate, BankTransaction } from '#shared/types/erp'
import { type Candidate, deductedSkonto, handPayment, type MatchInvoice, type MatchOutgoing, noInvoiceReason, type OwnAccounts, showForPrivate, suggest, suggestIncome, type SupplierHints } from './bankMatch'
import { type CamtBooking, CamtError, readCamt, type CamtStatement } from './camt'
import { settleEuro } from './incoming'
import { InvoiceError, InvoiceRepository, notRetracted } from './invoices'
import { exec, num, one, rows, type Sql, transaction } from './sql'
import { isRevolutCsv, readRevolutCsv } from './revolutCsv'
import { isZip, unzip, ZipError } from './unzip'
import { isXlsx, xlsxAsCsv } from './xlsx'

// Bank statements (Kontoauszüge) as CAMT files, from two kinds of account:
// - business account: the uploaded file is stored once and never changed or deleted, like a
//   received invoice (GoBD). Every booking is stored once, also when a later file covers the
//   same days again, so a debit without an invoice shows up. Bookings that need no invoice
//   (e.g. account fees) are set aside with a reason.
// - private account (today the owner pays the business from it): the file is only read, in
//   two steps. First the bookings that may have paid an incoming invoice are shown; then only
//   the ones the user assigned are stored. The file and all private bookings are dropped.
// Assigning a booking marks the invoice as paid on the booking day with the amount debited.
// Money coming in on the business account is assigned to the outgoing invoice a customer paid
// (it becomes a payment of that invoice) or to a supplier's credit note.

const COLUMNS = `id, bank_file_id AS fileId, account_kind AS accountKind, account_iban AS accountIban, booking_date AS bookingDate, value_date AS valueDate, amount_cents AS amountCents,
  currency, counterparty_name AS counterpartyName, counterparty_iban AS counterpartyIban, creditor_id AS creditorId, mandate_id AS mandateId,
  booking_text AS bookingText, purpose, status, incoming_invoice_id AS incomingInvoiceId,
  (SELECT p.invoice_id FROM invoice_payments p WHERE p.id = bank_transactions.invoice_payment_id) AS invoiceId, ignored_reason AS ignoredReason`

export interface ImportResult {
  fileId: number
  /** New bookings stored. */
  added: number
  /** Bookings already known from an earlier file. */
  known: number
  /** Of the added ones, transfers between own accounts and tax payments, set aside at once. */
  transfers: number
  accounts: string[]
}

/** A booking with what it may belong to (see withSuggestions). */
export type BankRow = BankTransaction & {
  suggestion: BankCandidate | null
  candidates: BankCandidate[]
  incomeSuggestion: BankIncomeCandidate | null
  incomeCandidates: BankIncomeCandidate[]
}

/** The XML files of an upload: the file itself, or the XML files inside a ZIP. */
function xmlFiles(data: Buffer): { format: 'zip' | 'xml', files: Buffer[] } {
  if (isZip(data)) {
    const files = unzip(data).filter(f => f.name.toLowerCase().endsWith('.xml')).map(f => f.content)
    if (files.length === 0) throw new InvoiceError('Die ZIP-Datei enthält keine XML-Dateien.')
    return { format: 'zip', files }
  }
  return { format: 'xml', files: [data] }
}

/**
 * The statements of an upload: CAMT (XML or ZIP) or Revolut's CSV. A broken or foreign file
 * becomes a German message; so does a file without any booked transaction.
 */
function readFile(data: Buffer): { container: 'zip' | 'xml' | 'csv' | 'xlsx', statements: (CamtStatement & { products?: string[] })[] } {
  try {
    // An Excel file (Revolut's "Excel" statement) is a ZIP too; its sheet is read as CSV.
    const text = isZip(data) && isXlsx(unzip(data)) ? xlsxAsCsv(data) : data.toString('utf8')
    const result = isRevolutCsv(text)
      ? { container: isZip(data) ? 'xlsx' as const : 'csv' as const, statements: [readRevolutCsv(text)] }
      : (() => {
          const { format, files } = xmlFiles(data)
          return { container: format, statements: files.flatMap(f => readCamt(f.toString('utf8'))) }
        })()
    if (result.statements.every(s => s.bookings.length === 0)) throw new InvoiceError('Die Datei enthält keine abgeschlossenen Buchungen.')
    return result
  }
  catch (e) {
    if (e instanceof CamtError || e instanceof ZipError) throw new InvoiceError(e.message)
    throw e
  }
}

async function knownKeys(db: Sql, keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  return new Set((await rows<{ key: string }>(db, 'SELECT entry_key AS `key` FROM bank_transactions WHERE entry_key IN (?)', [keys])).map(r => r.key))
}

async function insertBooking(db: Sql, b: CamtBooking, kind: 'business' | 'private', fileId: number | null, now: string): Promise<number> {
  const result = await exec(db, `INSERT INTO bank_transactions (bank_file_id, account_kind, account_iban, booking_date, value_date, amount_cents, currency,
    counterparty_name, counterparty_iban, creditor_id, mandate_id, end_to_end_id, booking_text, purpose, entry_key, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  [fileId, kind, b.accountIban, b.bookingDate, b.valueDate, b.amountCents, b.currency, b.counterpartyName, b.counterpartyIban,
    b.creditorId, b.mandateId, b.endToEndId, b.bookingText, b.purpose, b.key, now, now])
  return result.insertId
}

/**
 * Assigns an open booking to the incoming invoice it paid (a debit) or refunded (a credit),
 * and marks the invoice as paid on the booking day, from the booking's account (a private
 * account makes it a Privateinlage). The debited amount is kept when it differs from the
 * invoice (bank fee, exchange rate), as when marking by hand.
 */
async function assign(db: Sql, id: number, invoiceId: number, now: string): Promise<void> {
  const t = await one<{ status: string, amountCents: unknown, currency: string, bookingDate: string, accountKind: string }>(db,
    'SELECT status, amount_cents AS amountCents, currency, booking_date AS bookingDate, account_kind AS accountKind FROM bank_transactions WHERE id = ? FOR UPDATE', [id])
  if (t === null) throw new InvoiceError('Die Buchung gibt es nicht.')
  if (t.status !== 'open') throw new InvoiceError('Die Buchung ist schon zugeordnet oder beiseitegelegt.')
  if (t.currency !== 'EUR') throw new InvoiceError('Nur Buchungen in Euro können zugeordnet werden.')
  const amount = num(t.amountCents)
  const paid = Math.abs(amount)
  // An invoice in another currency entered before the debit gets its euro amount from the booking.
  await settleEuro(db, invoiceId, paid)
  const invoice = await one<{ status: string, kind: string, grossCents: unknown }>(db,
    'SELECT status, kind, gross_cents AS grossCents FROM incoming_invoices WHERE id = ? FOR UPDATE', [invoiceId])
  if (invoice === null || invoice.status === 'discarded') throw new InvoiceError('Die Eingangsrechnung gibt es nicht oder sie ist verworfen.')
  if (amount < 0 && invoice.kind !== 'invoice') throw new InvoiceError('Eine Abbuchung gehört zu einer Rechnung, nicht zu einer Gutschrift.')
  if (amount > 0 && invoice.kind !== 'credit') throw new InvoiceError('Ein Geldeingang gehört zu einer eigenen Rechnung oder zur Gutschrift eines Lieferanten, nicht zu einer Eingangsrechnung.')
  const taken = await one(db, `SELECT id FROM bank_transactions WHERE incoming_invoice_id = ? AND status = 'matched' LIMIT 1`, [invoiceId])
  if (taken !== null) throw new InvoiceError('Diese Eingangsrechnung ist schon einer anderen Buchung zugeordnet.')
  await exec(db, `UPDATE bank_transactions SET status = 'matched', incoming_invoice_id = ?, ignored_reason = NULL, updated_at = ? WHERE id = ?`, [invoiceId, now, id])
  await exec(db, `UPDATE incoming_invoices SET status = 'paid', paid_on = ?, paid_cents = ?, paid_from = ?, updated_at = ? WHERE id = ?`,
    [t.bookingDate, paid === num(invoice.grossCents) ? null : paid, t.accountKind, now, invoiceId])
}

/**
 * The issued invoices money can be assigned to (all, or one that is then locked): neither cancelled
 * nor settled, or settled with a payment entered by hand that no booking is assigned to yet.
 */
async function outgoing(db: Sql, id: number | null = null): Promise<MatchOutgoing[]> {
  const only = id === null ? '' : ' AND i.id = ?'
  const params = id === null ? [] : [id]
  const list = await rows<{ id: number, number: string, customerId: number, customerName: string, issueDate: string, grossCents: unknown, skontoBp: number | null, credited: unknown }>(db,
    `SELECT i.id, i.number, i.customer_id AS customerId, c.name AS customerName, i.issue_date AS issueDate, i.gross_cents AS grossCents, i.skonto_bp AS skontoBp,
      (SELECT COALESCE(SUM(s.gross_cents), 0) FROM invoices s WHERE s.preceding_invoice_id = i.id AND s.type = '381' AND s.partial = 1 AND s.status = 'final' AND ${notRetracted('s')}) AS credited
      FROM invoices i JOIN customers c ON c.id = i.customer_id
      WHERE i.type = '380' AND i.status = 'final'${only}
        AND NOT EXISTS (SELECT 1 FROM invoices s WHERE s.preceding_invoice_id = i.id AND s.type = '381' AND s.partial = 0 AND s.status = 'final' AND ${notRetracted('s')})
      ORDER BY i.issue_date DESC, i.id DESC${id === null ? '' : ' FOR UPDATE'}`, params)
  const payments = await rows<{ id: number, invoiceId: number, paidOn: string, amountCents: unknown, skontoCents: unknown, booked: unknown }>(db,
    `SELECT i.id, i.invoice_id AS invoiceId, i.paid_on AS paidOn, i.amount_cents AS amountCents, i.skonto_cents AS skontoCents,
      EXISTS (SELECT 1 FROM bank_transactions t WHERE t.invoice_payment_id = i.id) AS booked
      FROM invoice_payments i${id === null ? '' : ' WHERE i.invoice_id = ?'}`, params)
  return list.map((i) => {
    const own = payments.filter(p => p.invoiceId === i.id)
    const sum = (key: 'amountCents' | 'skontoCents') => own.reduce((s, p) => s + num(p[key]), 0)
    const used = sum('skontoCents')
    const grossCents = num(i.grossCents)
    return {
      id: i.id, number: i.number, customerId: i.customerId, customerName: i.customerName, issueDate: i.issueDate,
      openCents: openAmount({ grossCents, paidCents: sum('amountCents'), skontoPaidCents: used, creditedCents: num(i.credited) }),
      skontoCents: used > 0 ? 0 : skontoCents(grossCents, i.skontoBp),
      handPayments: own.filter(p => num(p.booked) === 0).map(p => ({ id: p.id, paidOn: p.paidOn, amountCents: num(p.amountCents) })),
    }
  }).filter(i => i.openCents > 0 || i.handPayments.length > 0)
}

/** "DE12 3456 …" → "DE123456…", to compare IBANs however they were typed. */
export const compactIban = (iban: string) => iban.replace(/\s+/g, '').toUpperCase()

/**
 * Whether an upload is from the business account. A CAMT statement names its IBAN, which must
 * be the IBAN of the company settings (the one on the invoices). Revolut's CSV names no IBAN;
 * there the product "Pro" (Revolut Pro, the business account) counts. Anything else is
 * private, also a file without IBAN, so private bookings are never stored by mistake. A file
 * with both is refused.
 */
export function accountKind(data: Buffer, businessIban: string | null): { kind: 'business' | 'private', accounts: string[] } {
  const statements = readFile(data).statements
  const business = businessIban === null ? null : compactIban(businessIban)
  const own = statements.flatMap(s => s.products !== undefined
    ? s.products.map(p => p === 'pro')
    : [s.accountIban !== null && s.accountIban === business])
  if (own.some(v => v) && !own.every(v => v)) {
    throw new InvoiceError('Die Datei enthält Buchungen vom Geschäftskonto und von anderen Konten. Bitte lade sie getrennt hoch.')
  }
  const accounts = [...new Set(statements.map(s => s.accountIban).filter(v => v !== null))]
  return { kind: own.length > 0 && own.every(v => v) ? 'business' : 'private', accounts }
}

/**
 * Imports a file of the business account, with the own accounts and names of the settings
 * (the business IBAN; the company and its owner for Einlage and Entnahme). Returns the message
 * for the user. Used by the page "Kontoauszüge" and by the Ablage (server/lib/erp/drop.ts).
 */
export async function importBusinessFile(bank: BankRepository, settings: { iban: string | null, name: string | null, contactName: string | null } | null,
  file: { name: string, data: Buffer }, now: string): Promise<string> {
  const own = { ibans: settings?.iban ? [compactIban(settings.iban)] : [], names: [settings?.name, settings?.contactName].filter((v): v is string => !!v) }
  const result = await bank.importBusiness(file, own, now)
  const known = result.known > 0 ? ` ${result.known} waren schon aus einer früheren Datei bekannt.` : ''
  const transfers = result.transfers > 0 ? ` ${result.transfers} davon brauchen keine Rechnung (Umbuchungen zwischen eigenen Konten, Zahlungen ans Finanzamt) und wurden beiseitegelegt.` : ''
  return `Geschäftskonto: ${result.added} ${result.added === 1 ? 'Buchung' : 'Buchungen'} eingelesen.${transfers}${known}`
}

export class BankRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * A business account: stores the file unchanged and every booking that is not known yet
   * from an earlier file. Transfers between own accounts (e.g. the tax pocket) are stored as
   * set aside, as they need no invoice.
   */
  async importBusiness(file: { name: string, data: Buffer }, own: OwnAccounts, now: string): Promise<ImportResult> {
    const sha = createHash('sha256').update(file.data).digest('hex')
    const same = await one<{ id: number }>(this.pool, 'SELECT id FROM bank_files WHERE file_sha256 = ?', [sha])
    if (same !== null) throw new InvoiceError('Diese Datei wurde bereits eingelesen.')
    const { container, statements } = readFile(file.data)
    const bookings = statements.flatMap(s => s.bookings)
    const accounts = [...new Set(statements.map(s => s.accountIban).filter(v => v !== null))]
    const dates = statements.flatMap(s => [s.fromDate, s.toDate]).filter(v => v !== null).sort()
    const formats = [...new Set(statements.map(s => s.format))].join(', ')
    return transaction(this.pool, async (db) => {
      const result = await exec(db, `INSERT INTO bank_files (file_name, file_type, file_sha256, format, accounts, from_date, to_date, entries, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [file.name.slice(0, 190), { zip: 'application/zip', xml: 'application/xml', csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[container], sha,
        formats.slice(0, 20), accounts.join(', ').slice(0, 255) || null, dates[0] ?? null, dates.at(-1) ?? null, bookings.length, now])
      const fileId = result.insertId
      await exec(db, 'INSERT INTO bank_file_contents (bank_file_id, content, created_at) VALUES (?, ?, ?)', [fileId, file.data, now])
      const existing = await knownKeys(db, bookings.map(b => b.key))
      let added = 0
      let transfers = 0
      for (const b of bookings) {
        if (existing.has(b.key)) continue
        existing.add(b.key)
        const id = await insertBooking(db, b, 'business', fileId, now)
        const reason = noInvoiceReason(b, { ibans: [...own.ibans, ...accounts], names: own.names })
        if (reason !== null) {
          await exec(db, `UPDATE bank_transactions SET status = 'ignored', ignored_reason = ? WHERE id = ?`, [reason, id])
          transfers++
        }
        added++
      }
      return { fileId, added, known: bookings.length - added, transfers, accounts }
    })
  }

  /**
   * A private account, step 1: reads the file and returns only the bookings that may have paid
   * an incoming invoice, with the candidates. Nothing is stored; private bookings stay private.
   */
  async previewPrivate(data: Buffer): Promise<{ bookings: (CamtBooking & { candidates: Candidate[], suggestion: Candidate | null })[], skipped: number }> {
    const all = readFile(data).statements.flatMap(s => s.bookings)
    const known = await knownKeys(this.pool, all.map(b => b.key))
    const fresh = all.filter(b => !known.has(b.key) && b.currency === 'EUR')
    const matches = suggest(fresh.map((b, i) => ({ ...b, id: i })), await this.matchableInvoices(), await this.supplierHints())
    const out = fresh.map((b, i) => {
      const m = matches.get(i)!
      // Only firm candidates (see showForPrivate). Everything else is private.
      const candidates = m.candidates.filter(showForPrivate)
      return { ...b, candidates, suggestion: m.suggestion }
    }).filter(b => b.candidates.length > 0)
    return { bookings: out, skipped: all.length - out.length }
  }

  /**
   * A private account, step 2: the same file again with the assignments the user confirmed
   * (booking key → incoming invoice). Only those bookings are stored, each assigned at once;
   * the file and every other booking are dropped.
   */
  async importPrivate(data: Buffer, assignments: Map<string, number>, now: string): Promise<number> {
    const all = readFile(data).statements.flatMap(s => s.bookings)
    const chosen = all.filter(b => assignments.has(b.key))
    if (chosen.length !== assignments.size) throw new InvoiceError('Die Zuordnungen passen nicht zur Datei. Bitte lies sie noch einmal ein.')
    if (new Set(assignments.values()).size !== assignments.size) throw new InvoiceError('Eine Eingangsrechnung kann nur einer Buchung zugeordnet werden.')
    return transaction(this.pool, async (db) => {
      const known = await knownKeys(db, chosen.map(b => b.key))
      if (known.size > 0) throw new InvoiceError('Eine der Buchungen ist schon gespeichert. Bitte lies die Datei noch einmal ein.')
      for (const b of chosen) {
        const id = await insertBooking(db, b, 'private', null, now)
        await assign(db, id, assignments.get(b.key)!, now)
      }
      return chosen.length
    })
  }

  async list(): Promise<BankTransaction[]> {
    const list = await rows<BankTransaction>(this.pool, `SELECT ${COLUMNS} FROM bank_transactions ORDER BY booking_date DESC, id DESC`)
    return list.map(t => ({ ...t, amountCents: num(t.amountCents) }))
  }

  async find(id: number): Promise<BankTransaction | null> {
    const t = await one<BankTransaction>(this.pool, `SELECT ${COLUMNS} FROM bank_transactions WHERE id = ?`, [id])
    return t === null ? null : { ...t, amountCents: num(t.amountCents) }
  }

  /** The booking an incoming invoice was assigned to, for its page. */
  async forInvoice(invoiceId: number): Promise<BankTransaction | null> {
    const t = await one<BankTransaction>(this.pool, `SELECT ${COLUMNS} FROM bank_transactions WHERE incoming_invoice_id = ? AND status = 'matched' LIMIT 1`, [invoiceId])
    return t === null ? null : { ...t, amountCents: num(t.amountCents) }
  }

  /** The outgoing invoices a credit can be assigned to. */
  matchableOutgoing(): Promise<MatchOutgoing[]> {
    return outgoing(this.pool)
  }

  /** The accounts each customer paid from, known from earlier assignments. */
  private async customerAccounts(): Promise<Map<number, string[]>> {
    const found = await rows<{ customerId: number, iban: string }>(this.pool, `SELECT DISTINCT i.customer_id AS customerId, t.counterparty_iban AS iban FROM bank_transactions t
      JOIN invoice_payments p ON p.id = t.invoice_payment_id JOIN invoices i ON i.id = p.invoice_id WHERE t.status = 'matched' AND t.counterparty_iban IS NOT NULL`)
    const out = new Map<number, string[]>()
    for (const r of found) out.set(r.customerId, [...(out.get(r.customerId) ?? []), r.iban])
    return out
  }

  /**
   * Every booking, the open ones with the incoming invoices (suggestion, candidates) and, for
   * money coming in on the business account, the outgoing invoices (income) they may belong to.
   */
  async withSuggestions(): Promise<{ transactions: BankRow[], incoming: MatchInvoice[], outgoing: MatchOutgoing[] }> {
    const [list, incoming, hints, outgoing, accounts] = await Promise.all([this.list(), this.matchableInvoices(), this.supplierHints(), this.matchableOutgoing(), this.customerAccounts()])
    const open = list.filter(t => t.status === 'open' && t.currency === 'EUR')
    const matches = suggest(open, incoming, hints)
    const income = suggestIncome(open.filter(t => t.accountKind === 'business'), outgoing, accounts)
    const none = { suggestion: null, candidates: [] }
    const transactions = list.map((t) => {
      const a = matches.get(t.id) ?? none
      const b = income.get(t.id) ?? none
      // One suggestion per booking: the surer one, and none if both are equally sure.
      const [sa, sb] = [a.suggestion?.score ?? 0, b.suggestion?.score ?? 0]
      return { ...t, suggestion: sa > sb ? a.suggestion : null, candidates: a.candidates, incomeSuggestion: sb > sa ? b.suggestion : null, incomeCandidates: b.candidates }
    })
    return { transactions, incoming, outgoing }
  }

  /**
   * Assigns an open credit of the business account to the outgoing invoice the customer paid.
   * It becomes a payment on the booking day (with the Skonto, if exactly that is missing); a
   * payment already entered by hand is linked instead, and takes over the day of the booking,
   * because that day decides in which year the income counts (§ 11 EStG).
   */
  async matchOutgoing(id: number, invoiceId: number, now: string): Promise<{ byHand: boolean, skontoCents: number, openCents: number }> {
    const invoices = new InvoiceRepository(this.pool)
    return transaction(this.pool, async (db) => {
      const t = await one<{ status: string, amountCents: unknown, currency: string, bookingDate: string, accountKind: string }>(db,
        'SELECT status, amount_cents AS amountCents, currency, booking_date AS bookingDate, account_kind AS accountKind FROM bank_transactions WHERE id = ? FOR UPDATE', [id])
      if (t === null) throw new InvoiceError('Die Buchung gibt es nicht.')
      if (t.status !== 'open') throw new InvoiceError('Die Buchung ist schon zugeordnet oder beiseitegelegt.')
      if (t.currency !== 'EUR') throw new InvoiceError('Nur Buchungen in Euro können zugeordnet werden.')
      const amountCents = num(t.amountCents)
      if (amountCents <= 0) throw new InvoiceError('Eine Abbuchung gehört zu einer Eingangsrechnung, nicht zu einer eigenen Rechnung.')
      const [invoice] = await outgoing(db, invoiceId)
      if (invoice === undefined) throw new InvoiceError('Diese Rechnung gibt es nicht, sie ist storniert oder schon bezahlt.')
      const existing = handPayment(invoice, { amountCents, bookingDate: t.bookingDate })
      if (existing === null && invoice.openCents === 0) throw new InvoiceError('Diese Rechnung ist schon bezahlt, mit einem anderen Betrag als dem der Buchung.')
      const skonto = existing === null ? deductedSkonto(invoice, amountCents) : 0
      const paymentId = existing ?? await invoices.addPaymentIn(db, invoiceId, { paidOn: t.bookingDate, amountCents, skontoCents: skonto, note: 'laut Kontoauszug' }, now)
      if (existing !== null) {
        const before = invoice.handPayments.find(p => p.id === existing)!.paidOn
        if (before !== t.bookingDate) {
          await exec(db, 'UPDATE invoice_payments SET paid_on = ? WHERE id = ?', [t.bookingDate, existing])
          await invoices.event(db, invoiceId, 'payment-date', `${before} → ${t.bookingDate} (Kontoauszug)`, now)
        }
      }
      await exec(db, `UPDATE bank_transactions SET status = 'matched', invoice_payment_id = ?, payment_by_hand = ?, ignored_reason = NULL, updated_at = ? WHERE id = ?`,
        [paymentId, existing === null ? 0 : 1, now, id])
      return { byHand: existing !== null, skontoCents: skonto, openCents: existing === null ? Math.max(0, invoice.openCents - amountCents - skonto) : invoice.openCents }
    })
  }

  async files(): Promise<BankFile[]> {
    const list = await rows<BankFile>(this.pool, `SELECT id, file_name AS fileName, format, accounts, from_date AS fromDate, to_date AS toDate, entries, created_at AS createdAt
      FROM bank_files ORDER BY id DESC`)
    return list.map(f => ({ ...f, entries: num(f.entries) }))
  }

  async file(id: number): Promise<{ content: Buffer, name: string, type: string } | null> {
    return one(this.pool, `SELECT c.content, f.file_name AS name, f.file_type AS type FROM bank_file_contents c
      JOIN bank_files f ON f.id = c.bank_file_id WHERE c.bank_file_id = ?`, [id])
  }

  /**
   * The invoices a booking may have paid: open ones, and paid ones that no booking is assigned
   * to yet (marked as paid by hand before the statement was read).
   */
  async matchableInvoices(): Promise<MatchInvoice[]> {
    const list = await rows<MatchInvoice>(this.pool, `SELECT i.id, i.supplier_id AS supplierId, s.name AS supplierName, i.kind, i.number,
      i.issue_date AS issueDate, i.due_date AS dueDate, i.gross_cents AS grossCents, i.currency,
      i.original_net_cents AS originalNetCents, i.original_tax_cents AS originalTaxCents, i.iban
      FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.status = 'open' OR (i.status = 'paid' AND NOT EXISTS (SELECT 1 FROM bank_transactions t WHERE t.incoming_invoice_id = i.id AND t.status = 'matched'))
      ORDER BY i.issue_date DESC, i.id DESC`)
    return list.map(i => ({ ...i, grossCents: num(i.grossCents), originalNetCents: num(i.originalNetCents), originalTaxCents: num(i.originalTaxCents) }))
  }

  /** Accounts and creditor ids per supplier: its master data, its invoices and earlier assignments. */
  async supplierHints(): Promise<Map<number, SupplierHints>> {
    const found = await rows<{ supplierId: number, iban: string | null, creditorId: string | null }>(this.pool, `
      SELECT id AS supplierId, iban, NULL AS creditorId FROM suppliers WHERE iban IS NOT NULL
      UNION SELECT supplier_id, iban, NULL FROM incoming_invoices WHERE iban IS NOT NULL AND status <> 'discarded'
      UNION SELECT i.supplier_id, t.counterparty_iban, t.creditor_id FROM bank_transactions t JOIN incoming_invoices i ON i.id = t.incoming_invoice_id
        WHERE t.status = 'matched'`)
    const hints = new Map<number, SupplierHints>()
    for (const r of found) {
      const h = hints.get(r.supplierId) ?? { ibans: [], creditorIds: [] }
      if (r.iban !== null && !h.ibans.includes(r.iban)) h.ibans.push(r.iban.replace(/\s+/g, '').toUpperCase())
      if (r.creditorId !== null && !h.creditorIds.includes(r.creditorId)) h.creditorIds.push(r.creditorId)
      hints.set(r.supplierId, h)
    }
    return hints
  }

  /**
   * Assigns an open booking to the incoming invoice it paid (a debit) or refunded (a credit),
   * and marks the invoice as paid on the booking day. The debited amount is kept when it
   * differs from the invoice (bank fee, exchange rate), as when marking by hand.
   */
  async match(id: number, invoiceId: number, now: string): Promise<void> {
    await transaction(this.pool, db => assign(db, id, invoiceId, now))
  }

  /**
   * Undoes an assignment: the invoice is open again. A booking of the business account is open
   * again too; one of a private account is deleted, as only assigned private bookings are kept.
   * The payment of an outgoing invoice goes with it, unless it had been entered by hand.
   */
  async unmatch(id: number, now: string): Promise<void> {
    await transaction(this.pool, async (db) => {
      const t = await one<{ status: string, invoiceId: number | null, paymentId: number | null, byHand: number, accountKind: string }>(db,
        'SELECT status, incoming_invoice_id AS invoiceId, invoice_payment_id AS paymentId, payment_by_hand AS byHand, account_kind AS accountKind FROM bank_transactions WHERE id = ? FOR UPDATE', [id])
      if (t !== null && t.status === 'matched' && t.paymentId !== null) {
        await exec(db, `UPDATE bank_transactions SET status = 'open', invoice_payment_id = NULL, payment_by_hand = 0, updated_at = ? WHERE id = ?`, [now, id])
        const payment = await one<{ invoiceId: number }>(db, 'SELECT invoice_id AS invoiceId FROM invoice_payments WHERE id = ?', [t.paymentId])
        if (payment !== null && num(t.byHand) === 0) await new InvoiceRepository(this.pool).deletePaymentIn(db, payment.invoiceId, t.paymentId, now)
        return
      }
      if (t === null || t.status !== 'matched' || t.invoiceId === null) throw new InvoiceError('Die Buchung ist keiner Rechnung zugeordnet.')
      if (t.accountKind === 'private') await exec(db, 'DELETE FROM bank_transactions WHERE id = ?', [id])
      else await exec(db, `UPDATE bank_transactions SET status = 'open', incoming_invoice_id = NULL, updated_at = ? WHERE id = ?`, [now, id])
      // Euros that equal the booking came from it (or from the same debit): without the booking they
      // are unknown again, so the right booking can fill them in.
      await exec(db, `UPDATE incoming_invoices SET net_cents = 0, tax_cents = 0, gross_cents = 0, exchange_rate = NULL
        WHERE id = ? AND status = 'paid' AND currency <> 'EUR' AND original_net_cents IS NOT NULL AND paid_cents IS NULL`, [t.invoiceId])
      await exec(db, `UPDATE incoming_invoices SET status = 'open', paid_on = NULL, paid_cents = NULL, paid_from = NULL, updated_at = ? WHERE id = ? AND status = 'paid'`, [now, t.invoiceId])
    })
  }

  /** Sets an open booking aside (no invoice needed or none to get), with the reason. */
  async ignore(id: number, reason: string, now: string): Promise<boolean> {
    const result = await exec(this.pool, `UPDATE bank_transactions SET status = 'ignored', ignored_reason = ?, updated_at = ? WHERE id = ? AND status = 'open' AND account_kind = 'business'`, [reason, now, id])
    return result.affectedRows > 0
  }

  async reopen(id: number, now: string): Promise<boolean> {
    const result = await exec(this.pool, `UPDATE bank_transactions SET status = 'open', ignored_reason = NULL, updated_at = ? WHERE id = ? AND status = 'ignored'`, [now, id])
    return result.affectedRows > 0
  }
}
