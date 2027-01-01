import { canAccess } from '#shared/lib/access'
import { IncomingRepository } from '../erp/incoming'
import { InvoiceRepository } from '../erp/invoices'
import { MailFileRepository } from '../erp/mailbox'
import { invoiceText } from '../erp/ocr'
import type { ErpReader } from '../erp/overview'
import { SalesRepository, termsFileName, WITHDRAWAL_FILE_NAME } from '../erp/sales'
import { SignatureRepository } from '../erp/signatures'
import type { ContentItem } from './protocol'
import { objectSchema, type ToolDef, ToolInputError, WithContent } from './tools'

// The documents themselves: the PDF and the e-invoice XML of an issued invoice, the PDF of a
// quote or order, and the file of an incoming invoice (PDF, photo or e-invoice). Claude gets the
// text (pdftotext; for scans and photos the OCR text the server makes anyway, server/lib/erp/ocr.ts),
// a photo also as an image, and the file itself as an embedded resource.

/** Larger files are described but not sent along (the text still is). */
export const MAX_FILE_BYTES = 5_000_000
const MAX_TEXT_CHARS = 100_000

const KINDS = ['invoice_pdf', 'invoice_xml', 'sales_pdf', 'sales_terms', 'sales_withdrawal', 'signature_pdf', 'incoming_file', 'waiting_file'] as const

/** The content items of a file: its text, an image for photos, and the file itself. */
export async function fileContent(data: Buffer, type: string, name: string, uri: string, readText = invoiceText): Promise<{ items: ContentItem[], text: string | null, problem: string | null }> {
  const items: ContentItem[] = []
  let text: string | null
  let problem: string | null = null
  if (type === 'application/xml' || type === 'text/xml') {
    text = data.toString('utf8')
  }
  else {
    const result = await readText(data, type)
    text = result.text.trim() === '' ? null : result.text
    problem = result.problem
  }
  if (text !== null) items.push({ type: 'text', text: `Text von ${name}:\n${text.slice(0, MAX_TEXT_CHARS)}` })
  if (data.length <= MAX_FILE_BYTES) {
    if (type === 'image/png' || type === 'image/jpeg') items.push({ type: 'image', data: data.toString('base64'), mimeType: type })
    else if (type === 'application/pdf') items.push({ type: 'resource', resource: { uri, mimeType: type, blob: data.toString('base64') } })
  }
  return { items, text, problem }
}

export const getDocument: ToolDef<ErpReader> = {
  name: 'get_document',
  title: 'Beleg lesen',
  description: 'Den Beleg selbst lesen: invoice_pdf / invoice_xml = PDF bzw. E-Rechnung (XML) einer festgeschriebenen Rechnung, sales_pdf = PDF eines ausgestellten Angebots oder Auftrags, sales_terms = die AGB, die damit verschickt werden (termsDate in get_sales_document), sales_withdrawal = die Widerrufsbelehrung, die Privatkunden dazu bekommen (withdrawal in get_sales_document), signature_pdf = das vor Ort unterschriebene oder per Link bestätigte PDF mit allen Anlagen (id aus list_signatures), incoming_file = die Datei einer Eingangsrechnung (PDF, Foto oder E-Rechnung), waiting_file = eine Datei, die noch auf das Erfassen wartet (id aus list_waiting_files). Liefert den Text der Datei, Fotos als Bild und PDFs als Datei.',
  // Each kind checks its own area below; the tool is listed for everyone with any of them.
  area: 'user',
  inputSchema: objectSchema({
    kind: { type: 'string', enum: [...KINDS], description: 'Welche Art von Beleg.' },
    id: { type: 'integer', description: 'ID der Rechnung, des Angebots/Auftrags, der Eingangsrechnung oder der wartenden Datei.' },
  }, ['kind', 'id']),
  run: async (args, { services, user }) => {
    const kind = args.oneOf('kind', KINDS)
    const id = args.id('id')
    const area = kind === 'incoming_file' || kind === 'waiting_file' ? 'purchasing' : 'sales'
    if (!canAccess(user.roles, area)) throw new ToolInputError('Für diese Belege fehlt dir die Berechtigung.')

    let file: { data: Buffer, type: string, name: string } | null = null
    if (kind === 'invoice_pdf' || kind === 'invoice_xml') {
      const found = await new InvoiceRepository(services.pool).file(id, kind === 'invoice_pdf' ? 'pdf' : 'xml')
      if (found !== null) file = { data: found.content, type: kind === 'invoice_pdf' ? 'application/pdf' : 'application/xml', name: `${found.number}.${kind === 'invoice_pdf' ? 'pdf' : 'xml'}` }
    }
    else if (kind === 'sales_pdf') {
      const found = await new SalesRepository(services.pool).file(id)
      if (found !== null) file = { data: found.content, type: 'application/pdf', name: `${found.number}.pdf` }
    }
    else if (kind === 'sales_terms') {
      const found = await new SalesRepository(services.pool).storedTerms(id)
      if (found !== null) file = { data: found.content, type: 'application/pdf', name: termsFileName(found.date) }
    }
    else if (kind === 'sales_withdrawal') {
      const found = await new SalesRepository(services.pool).storedWithdrawal(id)
      if (found !== null) file = { data: found, type: 'application/pdf', name: WITHDRAWAL_FILE_NAME }
    }
    else if (kind === 'signature_pdf') {
      const found = await new SignatureRepository(services.pool).signedFile(id)
      if (found !== null) file = { data: found.content, type: 'application/pdf', name: found.name }
    }
    else if (kind === 'waiting_file') {
      const found = await new MailFileRepository(services.pool).file(id)
      if (found !== null) file = { data: found.content, type: found.type, name: found.name }
    }
    else {
      const found = await new IncomingRepository(services.pool).file(id)
      if (found !== null) file = { data: found.content, type: found.type, name: found.name }
    }
    if (file === null) {
      throw new ToolInputError(kind === 'incoming_file' ? 'Diese Eingangsrechnung gibt es nicht.' : kind === 'waiting_file' ? 'Diese wartende Datei gibt es nicht.' : 'Dazu gibt es keinen Beleg. Entwürfe haben noch keinen; erst festgeschriebene Rechnungen, ausgestellte Angebote/Aufträge und geleistete Unterschriften.')
    }
    const { items, text, problem } = await fileContent(file.data, file.type, file.name, `cockpit://${kind}/${id}`)
    return new WithContent({
      name: file.name,
      mimeType: file.type,
      bytes: file.data.length,
      hasText: text !== null,
      ...(problem === null ? {} : { problem }),
      ...(file.data.length > MAX_FILE_BYTES ? { note: 'Die Datei ist zu groß, um sie mitzuschicken; der Text ist dabei.' } : {}),
    }, items)
  },
}
