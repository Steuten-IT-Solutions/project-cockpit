import { addDays, openAmount, REMINDER_DAYS, reminderText } from '#shared/lib/erp'
import { DOCUMENT_NAMES, dateIn, languageOf, REMINDER_TITLES } from '#shared/lib/language'
import type { PersonName } from '#shared/lib/personName'
import type { CompanySettings, InvoiceDetail } from '#shared/types/erp'
import { documentMail } from './documentMail'
import { InvoiceError } from './invoices'
import type { HtmlBody } from './mail'

// The next reminder of an overdue invoice (module 2): level, new deadline and text, in the
// language the invoice was issued in. `title` is the German name for the cockpit's own
// messages; subject and text are what the customer reads.

export interface ReminderDraft { level: number, title: string, newDueDate: string, openCents: number, subject: string, text: string, html: HtmlBody | null }

/** person: whom the text greets (the customer's addressee()); null = "Sehr geehrte Damen und Herren". */
export function nextReminder(invoice: InvoiceDetail, settings: CompanySettings | null, today: string, person: PersonName | null = null): ReminderDraft {
  if (invoice.status !== 'final' || invoice.type !== '380') throw new InvoiceError('Nur festgeschriebene Rechnungen können angemahnt werden.')
  if (invoice.state === 'cancelled') throw new InvoiceError('Die Rechnung ist storniert.')
  if (invoice.state === 'paid') throw new InvoiceError('Die Rechnung ist bezahlt.')
  if (invoice.state !== 'overdue') throw new InvoiceError('Die Rechnung ist noch nicht fällig.')
  const level = invoice.reminderLevel + 1
  const title = REMINDER_TITLES.de[level]
  if (title === undefined) throw new InvoiceError('Nach der 2. Mahnung schickt das Cockpit keine weitere. Der nächste Schritt wäre ein gerichtliches Mahnverfahren.')
  // A reminder sent earlier set a deadline; the next one waits until that has passed.
  const last = invoice.reminders.at(-1)
  if (last !== undefined && last.newDueDate >= today) throw new InvoiceError(`Die Frist der letzten Erinnerung läuft noch bis ${dateIn('de', last.newDueDate)}.`)
  if (settings === null) throw new InvoiceError('Bitte trage zuerst deine Firmendaten ein.')
  const openCents = openAmount(invoice)
  const newDueDate = addDays(today, REMINDER_DAYS)
  const language = languageOf(invoice.language)
  const template = reminderText({ level, number: invoice.number!, issueDate: invoice.issueDate!, dueDate: invoice.dueDate!, newDueDate, person }, language)
  const { text, html } = documentMail(template, {
    kind: 'invoice', language, number: invoice.number!, issueDate: invoice.issueDate, grossCents: invoice.grossCents, dueDate: invoice.dueDate, person,
    payment: { openCents, dueDate: invoice.dueDate!, skonto: null }, reminder: { newDueDate },
  }, settings, today)
  const subject = `${REMINDER_TITLES[language][level]}: ${DOCUMENT_NAMES[language].invoice} ${invoice.number} – ${settings.name}`
  return { level, title, newDueDate, openCents, subject, text, html }
}
