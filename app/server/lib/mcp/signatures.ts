import { InvoiceError } from '../erp/invoices'
import { signatureFromBody, SignatureRepository } from '../erp/signatures'
import type { ErpWriter } from './drafts'
import { page, PAGING } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// Signatures on site (page "Unterschriften") for Claude: read them, and prepare one. Signing
// and sending to the customer happen only in the browser.

type SignatureTool = ToolDef<ErpWriter>
const ID = { type: 'integer', minimum: 1 }

const listSignatures: SignatureTool = {
  name: 'list_signatures',
  title: 'Unterschriften auflisten',
  description: 'Vor Ort geleistete und vorbereitete Unterschriften. kind: document = Angebot oder Auftrag, job = Auftrag ohne Angebot, terms = nur AGB für künftige Aufträge. signedAt null = noch nicht unterschrieben. '
    + 'termsFuture = AGB in der Fassung termsDate gelten auch für künftige Aufträge, withdrawal = Privatkunde mit Widerrufsrecht, earlyStart = Beginn vor Ablauf der Widerrufsfrist verlangt. Das PDF liefert get_document mit kind signature_pdf.',
  area: 'sales',
  inputSchema: objectSchema({
    customerId: { ...ID, description: 'Nur Unterschriften dieses Kunden.' },
    documentId: { ...ID, description: 'Nur zu diesem Angebot oder Auftrag (id aus list_sales_documents).' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const list = await new SignatureRepository(services.pool).list({ customerId: args.int('customerId', { min: 1 }), documentId: args.int('documentId', { min: 1 }) })
    const { items, ...paging } = page(list, args)
    return { ...paging, signatures: items }
  },
}

const prepareSignature: SignatureTool = {
  name: 'prepare_signature',
  title: 'Unterschrift vorbereiten',
  description: 'Bereitet eine Unterschrift vor Ort vor: mit documentId für ein ausgestelltes Angebot oder einen Auftrag, sonst customerId und kind job (Auftrag ohne Angebot, mit subject und price) oder terms (nur AGB für künftige Aufträge). '
    + 'Unterschreiben lässt der Benutzer den Kunden im Cockpit; verwerfen geht auch nur dort.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    documentId: { ...ID, description: 'Ausgestelltes Angebot oder Auftrag (id aus list_sales_documents).' },
    customerId: { ...ID, description: 'Kunde (id aus list_customers), wenn documentId fehlt.' },
    kind: { type: 'string', enum: ['job', 'terms'], description: 'job = Auftrag ohne Angebot, terms = nur AGB.' },
    subject: { type: 'string', maxLength: 2000, description: 'Bei job: was gemacht werden soll. Der Kunde liest und unterschreibt diesen Text.' },
    price: { type: 'string', maxLength: 500, description: 'Bei job: Endpreis oder wie er berechnet wird. Nicht raten: Preise aus list_articles oder vom Benutzer.' },
  }),
  run: async (args, { services, user }) => {
    const input = signatureFromBody(args.all())
    if (typeof input === 'string') throw new ToolInputError(input)
    try {
      const id = await new SignatureRepository(services.pool).prepare(input, services, user.id)
      return { created: 'signature', id, page: `/erp/sign?id=${id}`, message: 'Vorbereitet. Unterschreiben lässt du den Kunden im Cockpit.' }
    }
    catch (e) {
      if (e instanceof InvoiceError) throw new ToolInputError(e.message)
      throw e
    }
  },
}

export const SIGNATURE_TOOLS: SignatureTool[] = [listSignatures, prepareSignature]
