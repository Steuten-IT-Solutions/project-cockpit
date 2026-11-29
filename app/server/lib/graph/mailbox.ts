import { DONE_FOLDER, type MailSource, NOTHING_FOLDER } from '../erp/mailbox'
import type { GraphClient } from './client'

// The mailbox for incoming invoices in Microsoft 365, read through Graph. It works like the
// IMAP fetch: the MIME source of each message is read ($value) and parsed by the same code,
// then the message moves to "Verarbeitet" or "Ohne Rechnung". The app needs the Exchange
// role "Application Mail.ReadWrite" for this one mailbox (moving is a change).
// https://learn.microsoft.com/graph/api/message-get (MIME: /messages/{id}/$value)

/** OData string literal: a single quote is doubled. */
const literal = (text: string) => `'${text.replace(/'/g, '\'\'')}'`

export function graphSource(client: GraphClient, mailbox: string): MailSource {
  const base = `/users/${encodeURIComponent(mailbox)}`
  const folders = new Map<string, string>()
  return {
    async prepare() {
      for (const name of [DONE_FOLDER, NOTHING_FOLDER]) {
        const found = await client.json<{ value: { id: string }[] }>('GET',
          `${base}/mailFolders?$select=id&$filter=${encodeURIComponent(`displayName eq ${literal(name)}`)}`)
        const id = found.value[0]?.id ?? (await client.json<{ id: string }>('POST', `${base}/mailFolders`, { json: { displayName: name } })).id
        folders.set(name, id)
      }
    },
    async list(limit) {
      const page = await client.json<{ value: { id: string }[] }>('GET',
        `${base}/mailFolders/inbox/messages?$select=id&$top=${limit}&$orderby=${encodeURIComponent('receivedDateTime asc')}`)
      return page.value.map(m => m.id)
    },
    async source(id, limit) {
      return client.bytes(`${base}/messages/${encodeURIComponent(id)}/$value`, limit)
    },
    async move(id, folder) {
      // Marked read first: the move gives the message a new id. A message marked read whose
      // move then fails stays in the inbox and is still fetched next time (list ignores isRead).
      // https://learn.microsoft.com/graph/api/message-update
      await client.call('PATCH', `${base}/messages/${encodeURIComponent(id)}`, { json: { isRead: true } })
      await client.call('POST', `${base}/messages/${encodeURIComponent(id)}/move`, { json: { destinationId: folders.get(folder) } })
    },
    async close() {},
  }
}
