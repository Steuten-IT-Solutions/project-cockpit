// The language of a customer's documents and e-mails. Each customer has one (German by
// default); invoices, quotes and order confirmations keep the language they were issued
// in. The PDF texts live on the PHP side (src/Invoicing/Texts.php); this file holds what
// the cockpit itself writes for the customer: e-mail texts, subjects, reminders and the
// notes it puts on new drafts. Keep both files' words the same (e.g. "Credit note").

export const LANGUAGES = { de: 'Deutsch', en: 'Englisch' } as const

export type Language = keyof typeof LANGUAGES

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(LANGUAGES, value)
}

/** A stored or sent value as a language; anything unknown (or missing) is German. */
export function languageOf(value: unknown): Language {
  return isLanguage(value) ? value : 'de'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * '2026-11-29' → '29.11.2026' (German) or '29 Nov 2026' (English, the month as a word so
 * that day and month cannot be swapped); '–' if empty. Like Texts::date() in PHP.
 */
export function dateIn(language: Language, value: string | null | undefined): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return '–'
  const [y, m, d] = [value.slice(0, 4), Number(value.slice(5, 7)), value.slice(8, 10)]
  return language === 'en' ? `${Number(d)} ${MONTHS[m - 1]} ${y}` : `${d}.${value.slice(5, 7)}.${y}`
}

/** '1.234,50 €' (German, no-break space) or '€1,234.50' (English). Like Texts::money() in PHP. */
export function moneyIn(language: Language, cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, language === 'en' ? ',' : '.')
  const fraction = String(abs % 100).padStart(2, '0')
  return language === 'en' ? `${sign}€${whole}.${fraction}` : `${sign}${whole},${fraction}\u00a0€`
}

export type DocumentKind = 'invoice' | 'cancellation' | 'correction' | 'quote' | 'order'

/** The document's name as a heading or at the start of a subject. */
export const DOCUMENT_NAMES: Record<Language, Record<DocumentKind, string>> = {
  de: { invoice: 'Rechnung', cancellation: 'Stornorechnung', correction: 'Rechnungskorrektur', quote: 'Angebot', order: 'Auftragsbestätigung' },
  en: { invoice: 'Invoice', cancellation: 'Cancellation invoice', correction: 'Credit note', quote: 'Quotation', order: 'Order confirmation' },
}

/**
 * The name inside a sentence, for {dokument}: German nouns keep their capital letter,
 * English ones are written small ("please find attached our invoice").
 */
export function documentWord(language: Language, kind: DocumentKind): string {
  const name = DOCUMENT_NAMES[language][kind]
  return language === 'en' ? name.toLowerCase() : name
}

/** {unser_dokument}: "unsere Rechnung", "unser Angebot" (the German possessive follows the gender), "our invoice". */
export function ourDocumentIn(language: Language, kind: DocumentKind): string {
  if (language === 'en') return `our ${documentWord('en', kind)}`
  return `${kind === 'quote' ? 'unser' : 'unsere'} ${DOCUMENT_NAMES.de[kind]}`
}

export const DEFAULT_MAIL_TEXTS: Record<Language, string> = {
  de: '{anrede}\n\nanbei erhalten Sie {unser_dokument} {nummer} über {betrag}.\n\nMit freundlichen Grüßen\n{absender}',
  en: '{anrede}\n\nPlease find attached {unser_dokument} {nummer} for {betrag}.\n\nKind regards\n{absender}',
}

/** "Rechnung R-2026-0001 – Steuten IT Solutions". */
export function mailSubject(language: Language, kind: DocumentKind, number: string, sellerName: string): string {
  return `${DOCUMENT_NAMES[language][kind]} ${number} – ${sellerName}`
}

/**
 * Notes the cockpit writes on new drafts. They stay editable in the draft, and are
 * printed on the document, so they are in the customer's language.
 */
export const NOTES = {
  servicePeriod: (l: Language, from: string, to: string) => `${l === 'en' ? 'Service period' : 'Leistungszeitraum'} ${dateIn(l, from)} – ${dateIn(l, to)}`,
  serviceOn: (l: Language, date: string) => `${l === 'en' ? 'Service on' : 'Leistung am'} ${dateIn(l, date)}`,
  forOrders: (l: Language, numbers: string[]) => l === 'en'
    ? `For ${numbers.length === 1 ? 'order' : 'orders'} ${numbers.join(', ')}`
    : `Zu ${numbers.length === 1 ? 'Auftrag' : 'Aufträgen'} ${numbers.join(', ')}`,
  fromDocument: (l: Language, kind: 'quote' | 'order', number: string, date: string) => l === 'en'
    ? `${kind === 'order' ? 'Order' : 'Quotation'} ${number} of ${dateIn(l, date)}`
    : `${kind === 'order' ? 'Auftrag' : 'Angebot'} ${number} vom ${dateIn(l, date)}`,
  cancellationReason: (l: Language, reason: string) => `${l === 'en' ? 'Reason for cancellation' : 'Grund der Stornierung'}: ${reason}`,
  correctionReason: (l: Language, reason: string) => `${l === 'en' ? 'Reason for correction' : 'Grund der Korrektur'}: ${reason}`,
}

/**
 * A position's service period as the PDF prints it (InvoicePdf::periodText): a single day as
 * one date, not as a range. Null without a period, or if the description already has exactly
 * this text on a line of its own (drafts from time entries had "Leistung am …" there).
 */
export function periodText(l: Language, line: { periodFrom?: string | null, periodTo?: string | null, description: string | null }): string | null {
  if (!line.periodFrom || !line.periodTo) return null
  const text = line.periodFrom === line.periodTo ? NOTES.serviceOn(l, line.periodFrom) : NOTES.servicePeriod(l, line.periodFrom, line.periodTo)
  return (line.description ?? '').split('\n').some(d => d.trim() === text) ? null : text
}

/** The heading of a draft's number on previews ("Rechnung ENTWURF"), like the watermark. */
export const DRAFT_NUMBER: Record<Language, string> = { de: 'ENTWURF', en: 'DRAFT' }

/** Dunning levels as named towards the customer (no fees, no interest). */
export const REMINDER_TITLES: Record<Language, Record<number, string>> = {
  de: { 1: 'Zahlungserinnerung', 2: '1. Mahnung', 3: '2. Mahnung' },
  en: { 1: 'Payment reminder', 2: 'First reminder', 3: 'Second reminder' },
}
