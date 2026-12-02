import { CUSTOMER_KINDS, type Line, totals, UNITS, VAT_RATES } from '#shared/lib/erp'
import { LANGUAGES } from '#shared/lib/language'
import { customerInput, draftInput, salesInput, timeInput } from '../erp/input'
import { InvoiceRepository } from '../erp/invoices'
import type { ErpReader } from '../erp/overview'
import { SalesRepository } from '../erp/sales'
import { TimeRepository } from '../erp/timeEntries'
import { dateSchema, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The tools that write, all of them on the sales side (role Verkauf). They only create things
// that are still open to change in the browser: drafts of invoices, quotes and orders, time
// entries and customers. Finalizing, sending, cancelling and payments stay in the browser on
// purpose, so nothing reaches a customer or the books without the user looking at it.
// The input goes through the same checks as the ERP's forms (server/lib/erp/input.ts).

/** The ERP of the request; writing also needs the current time (UTC). */
export interface ErpWriter extends ErpReader {
  now: () => string
}

type DraftTool = ToolDef<ErpWriter>

/**
 * The forms take amounts as German text ("1,5"). Claude sends numbers; 1.125 written as
 * "1.125" would read as one thousand one hundred twenty-five, so the point becomes a comma.
 */
export function germanNumber(value: unknown): unknown {
  return typeof value === 'number' && Number.isFinite(value) ? String(value).replace('.', ',') : value
}

/** The lines as the forms expect them (see LineForm in shared/lib/erp.ts). */
export function linesToForm(lines: unknown): unknown {
  if (!Array.isArray(lines)) return lines
  return lines.map((line: unknown) => {
    if (line === null || typeof line !== 'object') return line
    const l = line as Record<string, unknown>
    return { ...l, quantity: germanNumber(l.quantity), price: germanNumber(l.price), discount: germanNumber(l.discount ?? '') }
  })
}

/** Stops with the German message of the ERP's form check, so Claude can correct the input. */
function checked<T>(value: T | string): T {
  if (typeof value === 'string') throw new ToolInputError(value)
  return value
}

const ID = { type: 'integer', minimum: 1 }
const NUMBER = { type: 'number', exclusiveMinimum: 0 }
const UNIT = { type: 'string', enum: Object.keys(UNITS), description: `Einheit: ${Object.entries(UNITS).map(([k, v]) => `${k} = ${v}`).join(', ')}.` }
const VAT = { type: 'integer', enum: [...VAT_RATES], description: 'Umsatzsteuersatz in Prozent. Als Kleinunternehmer (siehe get_company_settings bzw. erp_overview) nur 0.' }

const LINES = {
  type: 'array',
  minItems: 1,
  maxItems: 100,
  description: 'Positionen des Dokuments. Preise netto in Euro, Zahlen mit Punkt als Dezimaltrennzeichen.',
  items: objectSchema({
    name: { type: 'string', maxLength: 150, description: 'Bezeichnung der Position.' },
    description: { type: 'string', maxLength: 500, description: 'Optionale Beschreibung.' },
    quantity: { ...NUMBER, description: 'Menge, höchstens drei Nachkommastellen.' },
    unit: UNIT,
    price: { type: 'number', minimum: 0, description: 'Einzelpreis netto in Euro, höchstens zwei Nachkommastellen.' },
    vatRate: VAT,
    discount: { type: 'number', minimum: 0, maximum: 100, description: 'Optionaler Rabatt in Prozent.' },
    periodFrom: dateSchema('Optional: Beginn des Leistungszeitraums (nur bei Rechnungen sichtbar).'),
    periodTo: dateSchema('Optional: Ende des Leistungszeitraums.'),
  }, ['name', 'quantity', 'unit', 'price', 'vatRate']),
}

const HEAD = {
  customerId: { ...ID, description: 'Kunde (id aus list_customers). Neue Kunden legt create_customer an.' },
  projectId: { ...ID, description: 'Optional: Projekt (id aus list_projects).' },
  note: { type: 'string', maxLength: 2000, description: 'Optionaler Hinweistext auf dem Dokument.' },
  lines: LINES,
}

/** Net, tax and gross of the lines, in cents and euros. */
function sums(lines: Line[]) {
  const t = totals(lines)
  return withEuro({ netCents: t.net, taxCents: t.tax, grossCents: t.gross })
}

/** What every draft tool answers: the new record, its totals and where to check it. */
function created(kind: string, id: number, path: string, extra: Record<string, unknown> = {}) {
  return {
    created: kind,
    id,
    ...extra,
    page: `${path}?id=${id}`,
    message: 'Gespeichert. Bitte im Cockpit prüfen; fertigstellen und versenden geht nur dort.',
  }
}

const createInvoiceDraft: DraftTool = {
  name: 'create_invoice_draft',
  title: 'Rechnungsentwurf anlegen',
  description: 'Legt einen Rechnungsentwurf an. Die Rechnung bekommt erst beim Fertigstellen im Cockpit eine Nummer; '
    + 'fertigstellen und versenden kann nur der Benutzer im Browser. Vorher mit list_customers und list_articles die ids und Preise holen.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    ...HEAD,
    deliveryDate: dateSchema('Leistungsdatum (Pflichtangabe nach § 14 Abs. 4 Nr. 6 UStG).'),
    paymentDays: { type: 'integer', minimum: 0, maximum: 120, description: 'Optional: Zahlungsziel in Tagen (sonst aus den Einstellungen).' },
  }, ['customerId', 'deliveryDate', 'lines']),
  run: async (args, { services }) => {
    const body = args.all()
    const draft = checked(await draftInput(services.master, { ...body, lines: linesToForm(body.lines) }))
    const id = await new InvoiceRepository(services.pool).createDraft(draft, services.now())
    return created('invoice_draft', id, '/erp/invoice', sums(draft.lines))
  },
}

const createSalesDraft: DraftTool = {
  name: 'create_sales_draft',
  title: 'Angebot oder Auftrag anlegen',
  description: 'Legt ein Angebot (kind quote) oder einen Auftrag (kind order) als Entwurf an. Versenden und annehmen geht nur im Cockpit.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    kind: { type: 'string', enum: ['quote', 'order'], description: 'quote = Angebot, order = Auftrag.' },
    ...HEAD,
    validUntil: dateSchema('Optional: Angebot gültig bis.'),
    deliveryDate: dateSchema('Optional: Leistungsdatum.'),
  }, ['kind', 'customerId', 'lines']),
  run: async (args, { services }) => {
    if (args.oneOf('kind', ['quote', 'order'] as const) === null) throw new ToolInputError('kind fehlt: quote (Angebot) oder order (Auftrag).')
    const body = args.all()
    const { kind, ...input } = checked(await salesInput(services.master, { ...body, lines: linesToForm(body.lines) }))
    const id = await new SalesRepository(services.pool).create(kind, input, services.now())
    return created(kind === 'order' ? 'order_draft' : 'quote_draft', id, '/erp/sales-document', sums(input.lines))
  },
}

const addTimeEntry: DraftTool = {
  name: 'add_time_entry',
  title: 'Zeit erfassen',
  description: 'Erfasst geleistete Zeit oder eine Leistung für einen Kunden. Sie wird später im Cockpit abgerechnet.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    workDate: dateSchema('Tag der Leistung.'),
    customerId: { ...ID, description: 'Kunde (id aus list_customers).' },
    projectId: { ...ID, description: 'Optional: Projekt (id aus list_projects).' },
    orderId: { ...ID, description: 'Optional: Auftrag (id aus list_sales_documents mit kind order).' },
    description: { type: 'string', maxLength: 500, description: 'Was gemacht wurde.' },
    quantity: { ...NUMBER, description: 'Menge, z. B. 1.5 Stunden.' },
    unit: UNIT,
    price: { type: 'number', minimum: 0, description: 'Preis je Einheit netto in Euro.' },
    vatRate: VAT,
  }, ['workDate', 'customerId', 'description', 'quantity', 'unit', 'price', 'vatRate']),
  run: async (args, { services }) => {
    const body = args.all()
    const entry = checked(await timeInput(services.master, services.pool, { ...body, quantity: germanNumber(body.quantity), price: germanNumber(body.price) }))
    const id = await new TimeRepository(services.pool).add(entry, services.now())
    return { created: 'time_entry', id, page: '/erp/time', message: 'Zeit erfasst.' }
  },
}

const createCustomer: DraftTool = {
  name: 'create_customer',
  title: 'Kunden anlegen',
  description: 'Legt einen neuen Kunden an. Vorher mit list_customers prüfen, ob es ihn schon gibt.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    kind: { type: 'string', enum: Object.keys(CUSTOMER_KINDS), description: 'business = Unternehmen, private = Privatperson.' },
    name: { type: 'string', maxLength: 100, description: 'Firmen- oder Personenname.' },
    contactName: { type: 'string', maxLength: 100, description: 'Optional: Ansprechpartner.' },
    street: { type: 'string', maxLength: 100 },
    postcode: { type: 'string', maxLength: 10, description: 'In Deutschland fünf Ziffern.' },
    city: { type: 'string', maxLength: 100 },
    country: { type: 'string', pattern: '^[A-Z]{2}$', description: 'Ländercode, Standard DE.' },
    language: { type: 'string', enum: Object.keys(LANGUAGES), description: 'Sprache der Dokumente, Standard de.' },
    email: { type: 'string', maxLength: 190 },
    vatId: { type: 'string', maxLength: 20, description: 'Optional: USt-IdNr. (nur bei Unternehmen).' },
    projectId: { ...ID, description: 'Optional: Projekt (id aus list_projects).' },
    note: { type: 'string', maxLength: 255 },
  }, ['kind', 'name', 'street', 'postcode', 'city']),
  run: async (args, { services }) => {
    const customer = checked(await customerInput(services.master, args.all()))
    const id = await services.master.addCustomer(customer, services.now())
    return created('customer', id, '/erp/customer', { name: customer.name })
  },
}

export const DRAFT_TOOLS: DraftTool[] = [createInvoiceDraft, createSalesDraft, addTimeEntry, createCustomer]
