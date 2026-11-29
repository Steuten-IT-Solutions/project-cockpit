import type { ParsedMail, MailFile } from './mailbox'
import { incomingType } from './files'

// Receipts captured on the phone without a network connection (public/offline.html keeps
// them in the browser's storage). Once the app is open again with a network and a login, it
// sends each one here. They join the files from the mailbox (incoming_mail_files) and wait on
// the page "Eingangsrechnungen" to be entered, so there is one place for everything that is
// still to be entered. The file's SHA-256 is unique there: sending the same receipt twice
// (e.g. after a connection broke before the answer arrived) stores it only once.

/** Shown as the "sender" of such a file in the list of waiting files. */
export const OFFLINE_SENDER = 'Offline erfasst'
export const MAX_OFFLINE_BYTES = 7_500_000
/** The phone's clock may be a little ahead; anything later than this is not believed. */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000
const MAX_AGE_MS = 366 * 24 * 60 * 60 * 1000

export interface OfflineInput { name: string | undefined, data: Buffer, note: string | undefined, capturedAt: string | undefined }

/**
 * Checks a sent receipt and turns it into the shape the mailbox code stores. Returns a German
 * message instead if the file cannot be taken; the phone then keeps it and shows the message.
 */
export function offlineReceipt(input: OfflineInput, now: Date): { mail: ParsedMail, file: MailFile } | string {
  if (input.data.length === 0) return 'Die Datei ist leer.'
  if (input.data.length > MAX_OFFLINE_BYTES) return 'Die Datei darf höchstens 7,5 MB groß sein.'
  // Recognized by the bytes, not by the name or the browser's claim.
  const type = incomingType(input.data)
  if (type === null || type === 'application/xml') return 'Bitte ein Foto (JPEG oder PNG) oder ein PDF.'
  const fallback = type === 'application/pdf' ? 'beleg-offline.pdf' : type === 'image/png' ? 'beleg-offline.png' : 'beleg-offline.jpg'
  const name = (input.name ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 190) || fallback
  const note = (input.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null
  const date = capturedDate(input.capturedAt, now)
  const mail: ParsedMail = { messageId: null, sender: OFFLINE_SENDER, subject: note, date, files: [] }
  return { mail, file: { name, data: input.data, type, sender: OFFLINE_SENDER, subject: note, date } }
}

/** When the receipt was captured, as the phone says; null if missing or implausible. */
export function capturedDate(value: string | undefined, now: Date): Date | null {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null
  const date = new Date(value)
  const ms = date.getTime()
  if (Number.isNaN(ms) || ms > now.getTime() + FUTURE_TOLERANCE_MS || ms < now.getTime() - MAX_AGE_MS) return null
  return date
}

/** The answer for the phone, by what the mailbox code did with the file. */
export function offlineMessage(result: 'booked' | 'new' | 'ignored' | 'known'): string {
  if (result === 'booked') return 'E-Rechnung gelesen und erfasst.'
  if (result === 'known') return 'Diese Datei war schon da.'
  if (result === 'ignored') return 'Diese Datei ist schon als Eingangsrechnung erfasst.'
  return 'Wartet unter Eingangsrechnungen auf das Erfassen.'
}
