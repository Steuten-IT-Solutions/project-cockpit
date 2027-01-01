import { isEmail, MAIL_SENDERS, type MailKind, senderFor } from '#shared/lib/erp'
import type { CompanySettings } from '#shared/types/erp'
import { InvoiceError } from './invoices'
import { type Attachment, type HtmlBody, MailError, type MailSender } from './mail'

// Sends a document (invoice, reminder, quote, order confirmation) to a customer from
// the sender set for that kind of document, else the general sender of the settings. The sent message reaches the mail archive as GoBD
// asks: from Postfix by always_bcc, from Microsoft 365 by the journal rule.

/** The recipient: the address typed in the dialog or the customer's. */
export function recipient(typed: unknown, customerEmail: string | null): string {
  const to = typeof typed === 'string' && typed.trim() !== '' ? typed.trim() : customerEmail
  if (to === null) throw new InvoiceError('Der Kunde hat keine E-Mail-Adresse. Bitte trage eine ein.')
  if (!isEmail(to)) throw new InvoiceError('Die E-Mail-Adresse ist ungültig.')
  return to
}

export async function sendDocument(mail: MailSender, settings: CompanySettings | null, kind: MailKind, to: string, subject: string, body: { text: string, html: HtmlBody | null }, attachments: Attachment[]): Promise<void> {
  const from = settings === null ? null : senderFor(settings, kind)
  if (settings === null || from === null) {
    const label = MAIL_SENDERS.find(s => s.kind === kind)!.label
    throw new InvoiceError(`Bitte trage unter ERP → Einstellungen einen Absender für E-Mails ein (allgemein oder für ${label}).`)
  }
  try {
    await mail({ from, to, replyTo: settings.email, subject, text: body.text, html: body.html, attachments })
  }
  catch (e) {
    console.error('[cockpit erp] mail:', (e as Error).message)
    if (e instanceof MailError) throw new InvoiceError(e.message)
    throw new InvoiceError('Die E-Mail konnte nicht übergeben werden. Bitte versuche es später noch einmal.')
  }
}
