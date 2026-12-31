import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { canAccess, type Role } from '#shared/lib/access'
import { isVatPaymentAccount, periodLabel, type VatPaymentAccount } from '#shared/lib/vat'
import type { DropResult } from '#shared/types/erp'
import { accountKind, BankRepository, compactIban, importBusinessFile } from './bank'
import { EngineInputError, type InvoiceEngine } from './engine'
import { incomingType } from './files'
import { MailFileRepository, type ParsedMail } from './mailbox'
import type { MasterData } from './masterData'
import { invoiceText, type TextResult } from './ocr'
import { isRevolutCsv } from './revolutCsv'
import { isZip, unzip, ZipError } from './unzip'
import { paymentFromReceipt, VatError, VatRepository } from './vat'
import { one } from './sql'
import { isXlsx, xlsxAsCsv } from './xlsx'

// The Ablage: one place to drop any file. Each file is recognized by its content (never by its
// name alone) and handed to the part of the ERP it belongs to, the same way its own page would:
// - a bank statement (CAMT XML or ZIP, Revolut CSV or Excel) → Kontoauszüge;
// - a transfer confirmation to the tax office ("… Umsatzsteuer 08/2026") → Umsatzsteuer;
// - an e-invoice (ZUGFeRD PDF, XRechnung CII or UBL) → entered as incoming invoice at once;
// - any other PDF or photo → waits under Eingangsrechnungen, to be checked and entered.
// Anything else is refused with a German reason and nothing is stored. The page (pages/erp/inbox.vue),
// the phone's "Teilen" menu (public/sw.js) and Claude (the MCP tool drop_file and
// the upload link of create_upload_link) all end up here.

/** Shown as the "sender" of a dropped file in the list of files waiting to be entered. */
export const DROP_SENDER = 'Ablage'
/** As for incoming invoices and the mailbox; requests to the cockpit carry at most 8 MB anyway (nuxt.config.ts). */
export const MAX_DROP_BYTES = 7_500_000

export class DropError extends Error {}

export type DropKind = 'bank' | 'document' | 'certificate' | 'unknown'

const CAMT_NAMESPACE = /urn:iso:std:iso:20022:tech:xsd:camt\.05[234]/

/**
 * What a file is, from its bytes: a bank statement, a document (PDF, photo or XML that may be an
 * e-invoice; looked at more closely in dropFile), an ELSTER certificate, or nothing known. Pure.
 */
export function classifyDrop(data: Buffer, name: string): DropKind {
  if (isZip(data)) {
    try {
      const files = unzip(data)
      // Revolut's "Excel" statement is a ZIP too.
      if (isXlsx(files)) return isRevolutCsv(xlsxAsCsv(data)) ? 'bank' : 'unknown'
      return files.some(f => f.name.toLowerCase().endsWith('.xml') && CAMT_NAMESPACE.test(f.content.subarray(0, 4000).toString('utf8'))) ? 'bank' : 'unknown'
    }
    catch (e) {
      if (e instanceof ZipError) return 'unknown'
      throw e
    }
  }
  const type = incomingType(data)
  if (type === 'application/xml') return CAMT_NAMESPACE.test(data.subarray(0, 4000).toString('utf8')) ? 'bank' : 'document'
  if (type !== null) return 'document'
  // A PKCS#12 file (.pfx) is binary DER: a SEQUENCE (0x30) with a long length.
  if (/\.(pfx|p12)$/i.test(name) || (data[0] === 0x30 && (data[1] === 0x80 || data[1] === 0x82 || data[1] === 0x83))) return 'certificate'
  if (isRevolutCsv(data.toString('utf8'))) return 'bank'
  return 'unknown'
}

/**
 * The month of a transfer confirmation to the tax office, from the reference the page
 * "Umsatzsteuer" suggests ("123/4567/8901 Umsatzsteuer 08/2026", shared/lib/vat.ts) and the
 * word "Finanzamt" (the recipient); null for anything else, e.g. an invoice that only names
 * its VAT. Pure.
 */
export function taxTransferPeriod(text: string): string | null {
  if (!/Finanzamt/i.test(text)) return null
  const ref = /Umsatzsteuer\s+(0[1-9]|1[0-2])\/(\d{4})/u.exec(text)
  return ref === null ? null : `${ref[2]}-${ref[1]}`
}

/**
 * Whether the text of a PDF is a bank statement printed as PDF: the ERP reads bookings only
 * from CAMT and Revolut's CSV/Excel, so such a PDF is not taken as an invoice. Pure.
 */
export function looksLikeStatement(text: string): boolean {
  const head = text.slice(0, 1500)
  return /\b(Kontoauszug|Account statement)\b/i.test(head) && !/\b(Rechnung|Invoice)\b/i.test(head)
}

/** Whether the business IBAN appears in a text (with or without spaces). Pure. */
export function mentionsIban(text: string, iban: string | null): boolean {
  if (iban === null || iban === '') return false
  return compactIban(text).includes(compactIban(iban))
}

export interface DropServices {
  pool: Pool
  master: MasterData
  engine: InvoiceEngine
  now: () => string
  today: () => string
}

export interface DropInput {
  name: string
  data: Buffer
  /** For a transfer confirmation: the account it was paid from, once the user said so. */
  paidFrom?: string
}

const UNKNOWN = 'Diese Datei kann ich keinem Bereich zuordnen. Erkannt werden Rechnungen und Belege (PDF, Foto, E-Rechnung), Kontoauszüge (CAMT, Revolut als CSV oder Excel) und Überweisungsbestätigungen ans Finanzamt.'

/**
 * Recognizes one dropped file and processes it. `roles` are the user's: each kind needs the role
 * of its page (bank statements and tax payments need super, invoices Einkauf). Throws a
 * DropError (or an InvoiceError of the part it went to) with the German reason.
 */
export async function dropFile(erp: DropServices, roles: Role[], userId: number | null, input: DropInput, readText: (data: Buffer, type: string) => Promise<TextResult> = invoiceText): Promise<DropResult> {
  const { data } = input
  const name = input.name.replace(/[\r\n\t]/g, ' ').trim().slice(0, 190)
  if (data.length === 0) throw new DropError('Die Datei ist leer.')
  if (data.length > MAX_DROP_BYTES) throw new DropError('Die Datei darf höchstens 7,5 MB groß sein.')
  const kind = classifyDrop(data, name)
  if (kind === 'certificate') throw new DropError('Das sieht nach einem ELSTER-Zertifikat aus. Es braucht die PIN, deshalb hinterlege es bitte unter Umsatzsteuer → ELSTER.')
  if (kind === 'unknown') throw new DropError(UNKNOWN)
  if (kind === 'bank') return bankStatement(erp, roles, { name: name || 'kontoauszug', data })

  const type = incomingType(data)!
  if (type === 'application/xml') {
    // Only an e-invoice is kept; any other XML would only wait as an unreadable file.
    try {
      await erp.engine.read(data)
    }
    catch (e) {
      if (e instanceof EngineInputError) throw new DropError('Die XML-Datei ist weder eine E-Rechnung (Format CII oder UBL) noch ein Kontoauszug (CAMT).')
      throw e
    }
  }
  else {
    // PDFs and photos: the text tells a tax transfer and a printed statement from an invoice.
    const read = await readText(data, type)
    const period = taxTransferPeriod(read.text)
    if (period !== null) return taxPayment(erp, roles, userId, { name: name || 'ueberweisung', data, type, paidFrom: input.paidFrom }, period, read)
    if (looksLikeStatement(read.text)) throw new DropError('Das ist ein Kontoauszug als PDF. Daraus kann das ERP keine Buchungen lesen: Bitte lade ihn als CAMT-Datei (XML/ZIP) oder bei Revolut als CSV oder Excel herunter und lege diese Datei hier ab.')
  }
  return incomingDocument(erp, roles, { name, data, type })
}

function needRole(roles: Role[], role: Role, what: string): void {
  if (!canAccess(roles, role)) throw new DropError(`${what} – dafür fehlt dir die Berechtigung. Bitte gib die Datei an jemanden mit der Rolle ${role === 'super' ? 'Super' : 'Einkauf'}.`)
}

async function bankStatement(erp: DropServices, roles: Role[], file: { name: string, data: Buffer }): Promise<DropResult> {
  needRole(roles, 'super', 'Das ist ein Kontoauszug')
  const settings = await erp.master.settings()
  const { kind } = accountKind(file.data, settings?.iban ?? null)
  if (kind === 'private') {
    // A private account is only read; what belongs to the business is chosen on its page.
    return {
      area: 'bank', done: false, next: 'bank-assign', link: '/erp/bank', period: null,
      message: 'Kontoauszug eines Privatkontos: Wähle unter Kontoauszüge, welche Abbuchungen Firmenrechnungen bezahlt haben. Gespeichert wird nur, was du dort zuordnest.',
    }
  }
  const message = await importBusinessFile(new BankRepository(erp.pool), settings, file, erp.now())
  return { area: 'bank', done: true, next: null, link: '/erp/bank', period: null, message }
}

async function taxPayment(erp: DropServices, roles: Role[], userId: number | null, file: { name: string, data: Buffer, type: string, paidFrom?: string },
  period: string, read: TextResult): Promise<DropResult> {
  needRole(roles, 'super', 'Das ist eine Überweisung ans Finanzamt')
  let paidFrom: VatPaymentAccount | null = null
  if (file.paidFrom !== undefined && file.paidFrom !== '') {
    if (!isVatPaymentAccount(file.paidFrom)) throw new DropError('Unbekanntes Konto.')
    paidFrom = file.paidFrom
  }
  else if (mentionsIban(read.text, (await erp.master.settings())?.iban ?? null)) {
    paidFrom = 'business'
  }
  if (paidFrom === null) {
    return {
      area: 'vat', done: false, next: 'vat-account', link: '/erp/vat', period,
      message: `Überweisung ans Finanzamt für ${periodLabel(period)} erkannt. Von welchem Konto hast du gezahlt?`,
    }
  }
  try {
    const message = await paymentFromReceipt(new VatRepository(erp.pool), {
      period, paidFrom, text: read.text, problem: read.problem, receipt: { name: file.name, type: file.type, content: file.data },
      userId, now: erp.now(), today: erp.today(),
    })
    return { area: 'vat', done: true, next: null, link: '/erp/vat', period, message: `Umsatzsteuer: ${message}` }
  }
  catch (e) {
    if (e instanceof VatError) throw new DropError(e.message)
    throw e
  }
}

/** An invoice or receipt: kept like a mailbox attachment, entered at once if it is an e-invoice. */
async function incomingDocument(erp: DropServices, roles: Role[], file: { name: string, data: Buffer, type: string }): Promise<DropResult> {
  needRole(roles, 'purchasing', 'Das ist eine Rechnung oder ein Beleg')
  const sha = createHash('sha256').update(file.data).digest('hex')
  const entered = await one<{ id: number }>(erp.pool, 'SELECT id FROM incoming_invoices WHERE file_sha256 = ?', [sha])
  if (entered !== null) {
    return { area: 'incoming', done: true, next: null, link: `/erp/incoming-invoice?id=${entered.id}`, period: null, message: 'Diese Datei ist schon als Eingangsrechnung erfasst.' }
  }
  const files = new MailFileRepository(erp.pool)
  const fallback = file.type === 'application/pdf' ? 'beleg.pdf' : file.type === 'application/xml' ? 'rechnung.xml' : file.type === 'image/png' ? 'beleg.png' : 'beleg.jpg'
  const date = new Date()
  const mail: ParsedMail = { messageId: null, sender: DROP_SENDER, subject: null, date, files: [] }
  const taken = await files.take(mail, { name: file.name || fallback, data: file.data, type: file.type, sender: DROP_SENDER, subject: null, date }, erp.engine, erp.now())
  const kept = await files.bySha(sha)
  const invoiceLink = kept?.incomingInvoiceId ? `/erp/incoming-invoice?id=${kept.incomingInvoiceId}` : null
  const result = (done: boolean, link: string | null, message: string): DropResult => ({
    area: 'incoming', done, next: done ? null : 'incoming-enter', link, period: null, message, ...(!done && kept !== null ? { waitingFileId: kept.id } : {}),
  })

  if (kept === null) throw new Error('dropped file not kept')
  if (taken === 'booked') {
    return result(true, invoiceLink, `E-Rechnung gelesen und als Eingangsrechnung erfasst.${kept.problem ? ` ${kept.problem}` : ''}`)
  }
  if (kept.status === 'booked') {
    return result(true, invoiceLink, 'Diese Datei ist schon als Eingangsrechnung erfasst.')
  }
  // Refused just now (e.g. an e-invoice in another currency): the reason, nothing waits.
  if (taken === 'ignored') throw new DropError(kept.problem ?? 'Die Datei konnte nicht als Eingangsrechnung erfasst werden.')
  if (kept.status === 'ignored') {
    return result(true, '/erp/incoming', 'Diese Datei wurde früher ignoriert. Unter Eingangsrechnungen → Ignorierte Dateien kannst du sie wiederherstellen.')
  }
  const waiting = `/erp/incoming?erfassen=${kept.id}`
  if (taken === 'known') return result(false, waiting, 'Diese Datei wartet schon unter Eingangsrechnungen auf das Erfassen.')
  return result(false, waiting, kept.problem
    ? `Wartet unter Eingangsrechnungen auf das Erfassen: ${kept.problem}`
    : 'Beleg abgelegt. Er wartet unter Eingangsrechnungen; beim Erfassen schlägt das ERP die Angaben aus dem Text vor.')
}
