import { InvoiceError } from '../erp/invoices'
import { signatureFromBody, SignatureRepository } from '../erp/signatures'
import { WithdrawalRepository } from '../erp/withdrawals'
import type { ErpWriter } from './drafts'
import { page, PAGING } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// Orders without a quote and signatures on site (pages "Aufträge" and "Unterschriften") for Claude: read them, and prepare one. Signing
// and sending to the customer happen only in the browser.

type SignatureTool = ToolDef<ErpWriter>
const ID = { type: 'integer', minimum: 1 }

const listSignatures: SignatureTool = {
  name: 'list_signatures',
  title: 'Aufträge und Unterschriften auflisten',
  description: 'Aufträge ohne Angebot (Seite „Aufträge“, kind job) und Unterschriften: vor Ort geleistete Unterschriften, Bestätigungen per Link und beides in Vorbereitung. kind: document = Angebot oder Auftrag, job = Auftrag ohne Angebot, terms = nur AGB für künftige Aufträge, rate = Stundensatz-Vereinbarung (price = Stundensatz, subject = wofür) samt AGB für künftige Aufträge; die neueste unterschriebene gilt. number = Auftragsnummer eines job, z. B. AU-2027-0001 (null: älterer Auftrag, heißt „Auftrag Nr. <id>“). signedAt null = noch nicht zugestimmt. '
    + 'channel: onsite = auf dem Bildschirm unterschrieben, link = per Link bestätigt (linkSentAt, linkExpiresAt). withdrawnAt = Kunde hat online widerrufen; withdrawals = alle Online-Widerrufe, signatureId null = noch keinem Vertrag zugeordnet. '
    + 'termsFuture = AGB in der Fassung termsDate gelten auch für künftige Aufträge, withdrawal = Privatkunde mit Widerrufsrecht, earlyStart = Beginn vor Ablauf der Widerrufsfrist verlangt, appointmentStart = Termin aus „Mein Kalender“, den der Auftrag nennt (UTC; bei appointmentAllDay nur der Tag), appointmentCount = wie viele Termine zum Auftrag gehören. Das PDF liefert get_document mit kind signature_pdf.',
  area: 'sales',
  inputSchema: objectSchema({
    customerId: { ...ID, description: 'Nur Unterschriften dieses Kunden.' },
    kind: { type: 'string', enum: ['document', 'job', 'terms', 'rate'], description: 'Nur diese Art, z. B. job für Aufträge ohne Angebot.' },
    documentId: { ...ID, description: 'Nur zu diesem Angebot oder Auftrag (id aus list_sales_documents).' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const list = await new SignatureRepository(services.pool).list({ customerId: args.int('customerId', { min: 1 }), documentId: args.int('documentId', { min: 1 }) })
    const kind = args.all().kind
    const { items, ...paging } = page(kind === undefined ? list : list.filter(s => s.kind === kind), args)
    return { ...paging, signatures: items, withdrawals: await new WithdrawalRepository(services.pool).list() }
  },
}

const prepareSignature: SignatureTool = {
  name: 'prepare_signature',
  title: 'Unterschrift vorbereiten',
  description: 'Bereitet eine Unterschrift vor Ort vor: mit documentId für ein ausgestelltes Angebot oder einen Auftrag, sonst customerId und kind rate (Stundensatz-Vereinbarung samt AGB, einmal je Kunde, mit price), job (Auftrag ohne Angebot, mit subject und price) oder terms (nur AGB für künftige Aufträge). Firmen brauchen mit einer Stundensatz-Vereinbarung keinen job je Einsatz, Privatkunden schon (Widerrufsbelehrung). Die Dauer muss nie angegeben werden. '
    + 'Unterschreiben lassen oder den Link zum Bestätigen senden kann der Benutzer nur im Cockpit; verwerfen geht auch nur dort.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    documentId: { ...ID, description: 'Ausgestelltes Angebot oder Auftrag (id aus list_sales_documents).' },
    customerId: { ...ID, description: 'Kunde (id aus list_customers), wenn documentId fehlt.' },
    kind: { type: 'string', enum: ['rate', 'job', 'terms'], description: 'rate = Stundensatz-Vereinbarung, job = Auftrag ohne Angebot, terms = nur AGB.' },
    subject: { type: 'string', maxLength: 2000, description: 'Bei job: was gemacht werden soll. Der Kunde liest und unterschreibt diesen Text. Bei rate: wofür der Stundensatz gilt (leer: Beratung und IT-Support).' },
    price: { type: 'string', maxLength: 500, description: 'Bei job: Endpreis oder wie er berechnet wird. Bei rate: der Stundensatz, z. B. „90,00 € je Stunde“. Nicht raten: Preise aus list_articles oder vom Benutzer.' },
  }),
  run: async (args, { services, user }) => {
    const input = signatureFromBody(args.all())
    if (typeof input === 'string') throw new ToolInputError(input)
    try {
      const signatures = new SignatureRepository(services.pool)
      const id = await signatures.prepare(input, services, user.id)
      return { created: 'signature', id, number: (await signatures.find(id, services.master))?.number ?? null, page: input.kind === 'job' ? `/erp/order?id=${id}` : `/erp/sign?id=${id}`, message: `Vorbereitet. Unterschreiben lassen oder den Link senden kannst du im Cockpit unter „${input.kind === 'job' ? 'Aufträge' : 'Unterschriften'}“.` }
    }
    catch (e) {
      if (e instanceof InvoiceError) throw new ToolInputError(e.message)
      throw e
    }
  },
}

export const SIGNATURE_TOOLS: SignatureTool[] = [listSignatures, prepareSignature]
