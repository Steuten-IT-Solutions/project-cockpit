import { type MailSender, MailError, mimeMessage, type OutgoingMail } from '../erp/mail'
import { bareAddress, type Mailer } from '../status/notifier'
import { GraphError } from './client'
import { graphProblem, type MicrosoftGraph } from './microsoft'

// Sending through Microsoft Graph: the same MIME message the server's sendmail gets, posted
// to /users/{sender}/sendMail. Microsoft keeps a copy in the sender's "Gesendete Elemente"
// and the journal rule hands one to the mail archive.
// https://learn.microsoft.com/graph/api/user-sendmail (MIME: base64 in a text/plain body)

/** Graph takes at most 4 MB per request; base64 makes the message a third larger. */
export const MAX_GRAPH_MIME_BYTES = 2_900_000

export async function sendViaGraph(graph: MicrosoftGraph, mail: OutgoingMail, now: string): Promise<void> {
  const mime = mimeMessage(mail)
  if (Buffer.byteLength(mime) > MAX_GRAPH_MIME_BYTES) throw new MailError('Die E-Mail ist zu groß für den Versand über Microsoft 365 (höchstens etwa 2,5 MB Anhänge).')
  const client = await graph.client()
  if (client === null) throw new MailError('Der Versand über Microsoft 365 ist eingeschaltet, aber nicht fertig eingerichtet (ERP → Einstellungen).')
  const sender = bareAddress(mail.from)
  try {
    await client.call('POST', `/users/${encodeURIComponent(sender)}/sendMail`, { text: Buffer.from(mime).toString('base64') })
    await graph.remember(client, now)
  }
  catch (e) {
    if (e instanceof GraphError) throw new MailError(`Versand über Microsoft 365 als ${sender} fehlgeschlagen. ${graphProblem(e)}`)
    throw e
  }
}

/**
 * The sender the cockpit uses: Microsoft Graph when it is switched on in the settings, else
 * the fallback (the server's sendmail). Decided per message, so switching needs no restart.
 */
export function switchingSender(graph: MicrosoftGraph, fallback: MailSender, now: () => string): MailSender {
  return async mail => (await graph.enabled('send')) ? sendViaGraph(graph, mail, now()) : fallback(mail)
}

/** The same switch for the alert e-mails (Notifier's Mailer: true when delivered). */
export function switchingMailer(graph: MicrosoftGraph, fallback: Mailer, now: () => string): Mailer {
  return async (to, from, subject, body) => {
    if (!(await graph.enabled('send'))) return fallback(to, from, subject, body)
    try {
      await sendViaGraph(graph, { from, to, subject, text: body, attachments: [] }, now())
      return true
    }
    catch (e) {
      console.error('[cockpit alerts] mail:', (e as Error).message)
      return false
    }
  }
}
