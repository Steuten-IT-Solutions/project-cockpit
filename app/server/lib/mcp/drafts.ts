import { cleanText, CUSTOMER_KINDS, type Line, linesFromForm, priceText, SUBSCRIPTION_INTERVALS, totals, UNITS, VAT_RATES } from '#shared/lib/erp'
import { LANGUAGES } from '#shared/lib/language'
import { SALUTATIONS } from '#shared/lib/personName'
import { catalogFromBody, categoryFromBody, priceFromBody } from '../erp/forms'
import { customerInput, draftInput, salesInput, timeInput } from '../erp/input'
import type { InvoiceEngine } from '../erp/engine'
import { InvoiceError, InvoiceRepository } from '../erp/invoices'
import type { ErpReader } from '../erp/overview'
import { SalesRepository } from '../erp/sales'
import { TimeRepository } from '../erp/timeEntries'
import { dateSchema, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The tools that write, all of them on the sales side (role Verkauf). They only create or change
// things that are still open to change in the browser: drafts of invoices, quotes and orders,
// time entries, customers, and the articles with their price lists (which only propose prices;
// documents keep the price they were written with). Finalizing, sending, cancelling and payments
// stay in the browser on purpose, so nothing reaches a customer or the books without the user
// looking at it. The input goes through the same checks as the ERP's forms (server/lib/erp/input.ts,
// server/lib/erp/forms.ts).

/** The ERP of the request; writing also needs the current time (UTC). */
export interface ErpWriter extends ErpReader {
  now: () => string
  /** Reads e-invoices (needed by drop_file, server/lib/mcp/inbox.ts). */
  engine: InvoiceEngine
  timezone: string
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
    discountReason: { type: 'string', maxLength: 100, description: 'Optional: Grund für den Rabatt, z. B. „Treuerabatt“. Steht auf dem Beleg; ohne Rabatt ignoriert.' },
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
    paymentDays: { type: 'integer', minimum: 0, maximum: 120, description: 'Optional: Zahlungsziel in Tagen. Ohne Angabe gilt die Zahlungsbedingung des Kunden samt Skonto; mit Angabe gilt Skonto nur, wenn skontoPercent und skontoDays mitkommen.' },
    skontoPercent: { type: 'number', exclusiveMinimum: 0, maximum: 99.99, description: 'Optional, nur mit paymentDays: Skonto in Prozent, z. B. 2.' },
    skontoDays: { type: 'integer', minimum: 0, maximum: 120, description: 'Optional, nur mit paymentDays: Skontofrist in Tagen ab Rechnungsdatum, höchstens paymentDays.' },
  }, ['customerId', 'deliveryDate', 'lines']),
  run: async (args, { services }) => {
    const body = args.all()
    const draft = checked(await draftInput(services.master, { ...body, lines: linesToForm(body.lines) }))
    const id = await new InvoiceRepository(services.pool).createDraft(draft, services.now())
    return created('invoice_draft', id, '/erp/invoice', sums(draft.lines))
  },
}

const createCreditDraft: DraftTool = {
  name: 'create_credit_draft',
  title: 'Korrektur oder Storno anlegen',
  description: 'Legt zu einer festgeschriebenen Rechnung einen Entwurf an: kind correction = Rechnungskorrektur (schreibt einen Teil gut), cancellation = Stornorechnung (hebt die ganze Rechnung auf). '
    + 'lines enthält nur, was gutgeschrieben wird, mit positiven Mengen und Preisen (das Minus setzt das Cockpit), nicht die berichtigten Werte. Festschreiben und versenden kann nur der Benutzer im Browser.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    invoiceId: { ...ID, description: 'Rechnung (id aus list_invoices).' },
    kind: { type: 'string', enum: ['correction', 'cancellation'], description: 'correction = Rechnungskorrektur, cancellation = Stornorechnung.' },
    reason: { type: 'string', maxLength: 300, description: 'Optional: Grund, steht auf dem Dokument.' },
    lines: { ...LINES, description: 'Nur bei correction und dort Pflicht: was gutgeschrieben wird. Preise netto in Euro.' },
  }, ['invoiceId', 'kind']),
  run: async (args, { services }) => {
    const kind = args.oneOf('kind', ['correction', 'cancellation'] as const)
    const invoiceId = args.id('invoiceId')
    if (kind === null || invoiceId === null) throw new ToolInputError('invoiceId und kind (correction oder cancellation) sind Pflicht.')
    const body = args.all()
    if (kind === 'correction' && body.lines === undefined) throw new ToolInputError('lines fehlt: die Positionen, die gutgeschrieben werden.')
    const lines = kind === 'correction' ? checked(linesFromForm(linesToForm(body.lines), false)) : null
    const invoices = new InvoiceRepository(services.pool)
    try {
      const id = await invoices.draftCredit(invoiceId, kind === 'correction', lines, cleanText(body.reason, 300), services.now())
      return created(`${kind}_draft`, id, '/erp/invoice', lines === null ? {} : sums(lines))
    }
    catch (e) {
      if (e instanceof InvoiceError) throw new ToolInputError(e.message)
      throw e
    }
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
    articleId: { ...ID, description: 'Optional: Artikel (id aus list_articles). Sein Name wird zur Rechnungsposition, description steht darunter.' },
    description: { type: 'string', maxLength: 500, description: 'Was gemacht wurde (ohne articleId Pflicht; die erste Zeile wird dann zur Rechnungsposition).' },
    startTime: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Bei Einheit HUR: Beginn, z. B. 09:00. Mit endTime wird die Menge daraus berechnet (minutengenau, ohne Aufrunden); quantity dann weglassen.' },
    endTime: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Bei Einheit HUR: Ende, z. B. 11:10 (vor dem Beginn = über Mitternacht).' },
    quantity: { ...NUMBER, description: 'Menge, z. B. 1.5 Stunden. Nicht nötig, wenn startTime und endTime angegeben sind.' },
    unit: UNIT,
    price: { type: 'number', minimum: 0, description: 'Preis je Einheit netto in Euro. Für einen Artikel den Preis aus list_articles mit customerId und date (effectivePriceCents) nehmen: er berücksichtigt Kunden-, Kategorie- und Sonderpreise.' },
    vatRate: VAT,
    discount: { type: 'number', minimum: 0, maximum: 100, description: 'Optional: Rabatt in Prozent, z. B. 10.' },
    discountReason: { type: 'string', maxLength: 100, description: 'Optional: Grund für den Rabatt, z. B. „Treuerabatt“. Kommt mit auf die Rechnung; ohne Rabatt ignoriert.' },
  }, ['workDate', 'customerId', 'unit', 'price', 'vatRate']),
  run: async (args, { services }) => {
    const body = args.all()
    const entry = checked(await timeInput(services.master, services.pool, { ...body, quantity: germanNumber(body.quantity), price: germanNumber(body.price), discount: germanNumber(body.discount ?? '') }))
    const id = await new TimeRepository(services.pool).add(entry, services.now())
    return { created: 'time_entry', id, page: '/erp/time', message: 'Zeit erfasst.' }
  },
}

// Salutation of a person: mr = Herr, ms = Frau; leave out if unknown (e-mails then greet without one).
const SALUTATION = { type: 'string', enum: Object.keys(SALUTATIONS), description: 'Privatperson: Anrede, mr = Herr, ms = Frau (optional, nicht raten).' }

const createCustomer: DraftTool = {
  name: 'create_customer',
  title: 'Kunden anlegen',
  description: 'Legt einen neuen Kunden an. Vorher mit list_customers prüfen, ob es ihn schon gibt.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    kind: { type: 'string', enum: Object.keys(CUSTOMER_KINDS), description: 'business = Unternehmen, private = Privatperson.' },
    name: { type: 'string', maxLength: 100, description: 'Firmenname (bei business Pflicht). Bei private statt firstName/lastName möglich: wird am letzten Leerzeichen in Vor- und Nachname geteilt.' },
    salutation: SALUTATION,
    firstName: { type: 'string', maxLength: 100, description: 'Privatperson: Vorname (optional).' },
    lastName: { type: 'string', maxLength: 100, description: 'Privatperson: Nachname (Pflicht, wenn name fehlt).' },
    contactSalutation: { ...SALUTATION, description: 'Unternehmen: Anrede des Ansprechpartners (optional).' },
    contactFirstName: { type: 'string', maxLength: 100, description: 'Unternehmen: Vorname des Ansprechpartners (optional).' },
    contactLastName: { type: 'string', maxLength: 100, description: 'Unternehmen: Nachname des Ansprechpartners.' },
    contactName: { type: 'string', maxLength: 100, description: 'Unternehmen: Ansprechpartner als ganzer Name, statt contactFirstName/contactLastName; wird am letzten Leerzeichen geteilt.' },
    street: { type: 'string', maxLength: 100 },
    postcode: { type: 'string', maxLength: 10, description: 'In Deutschland fünf Ziffern.' },
    city: { type: 'string', maxLength: 100 },
    country: { type: 'string', pattern: '^[A-Z]{2}$', description: 'Ländercode, Standard DE.' },
    language: { type: 'string', enum: Object.keys(LANGUAGES), description: 'Sprache der Dokumente, Standard de.' },
    email: { type: 'string', maxLength: 190 },
    vatId: { type: 'string', maxLength: 20, description: 'Optional: USt-IdNr. (nur bei Unternehmen).' },
    projectId: { ...ID, description: 'Optional: Projekt (id aus list_projects).' },
    categoryId: { ...ID, description: 'Optional: Kundenkategorie (id aus list_customer_categories), z. B. Privat; für Preise je Kategorie.' },
    note: { type: 'string', maxLength: 255 },
  }, ['kind', 'street', 'postcode', 'city']),
  run: async (args, { services }) => {
    const customer = checked(await customerInput(services.master, args.all()))
    const id = await services.master.addCustomer(customer, services.now())
    return created('customer', id, '/erp/customer', { name: customer.name })
  },
}

const ARTICLE_FIELDS = {
  name: { type: 'string', maxLength: 150, description: 'Bezeichnung, wie sie auf Rechnungen steht.' },
  description: { type: 'string', maxLength: 500, description: 'Optionale Beschreibung (leerer Text entfernt sie).' },
  unit: UNIT,
  price: { type: 'number', minimum: 0, description: 'Preis je Einheit in Euro (netto; als Kleinunternehmer ist das der Endpreis), höchstens zwei Nachkommastellen.' },
  vatRate: VAT,
  intervalMonths: { type: 'integer', enum: [0, ...Object.keys(SUBSCRIPTION_INTERVALS).map(Number)], description: `Abrechnungsrhythmus für wiederkehrende Rechnungen in Monaten (${Object.entries(SUBSCRIPTION_INTERVALS).map(([k, v]) => `${k} = ${v}`).join(', ')}), 0 = keiner.` },
}

/** The article as the form check expects it; missing fields keep the current values. */
function articleBody(args: Record<string, unknown>, current?: { name: string, description: string | null, unit: string, unitPriceCents: number, vatRate: number, intervalMonths: number | null }) {
  const pick = <T>(key: string, fallback: T) => (args[key] === undefined ? fallback : args[key])
  return {
    name: pick('name', current?.name),
    description: pick('description', current?.description ?? ''),
    unit: pick('unit', current?.unit ?? 'HUR'),
    price: args.price === undefined ? (current ? priceText(current.unitPriceCents) : undefined) : germanNumber(args.price),
    vatRate: pick('vatRate', current?.vatRate ?? 0),
    intervalMonths: pick('intervalMonths', current?.intervalMonths ?? 0),
  }
}

const createArticle: DraftTool = {
  name: 'create_article',
  title: 'Artikel anlegen',
  description: 'Legt einen neuen Artikel (Leistung oder Produkt) an. Vorher mit list_articles prüfen, ob es ihn schon gibt.',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema(ARTICLE_FIELDS, ['name', 'unit', 'price', 'vatRate']),
  run: async (args, { services }) => {
    const settings = await services.master.settings()
    const item = checked(catalogFromBody(articleBody(args.all()), settings?.smallBusiness ?? true))
    const id = await services.master.addCatalogItem(item, services.now())
    return created('article', id, '/erp/article', withEuro({ name: item.name, unitPriceCents: item.unitPriceCents }))
  },
}

const updateArticle: DraftTool = {
  name: 'update_article',
  title: 'Artikel ändern',
  description: 'Ändert einen Artikel; nur die angegebenen Felder ändern sich. Bestehende Rechnungen, Angebote und wiederkehrende Rechnungen behalten ihre Positionen. '
    + 'archived true archiviert ihn (er wird nicht mehr zur Auswahl angeboten), false holt ihn zurück.',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema({
    articleId: { ...ID, description: 'Artikel (id aus list_articles).' },
    ...ARTICLE_FIELDS,
    archived: { type: 'boolean', description: 'Optional: archivieren (true) oder wieder aktivieren (false).' },
    isDefault: { type: 'boolean', description: 'Optional: Standardartikel (true). Sein Preis wird in Aufträgen und Stundensatz-Vereinbarungen vorgeschlagen; es gibt höchstens einen.' },
  }, ['articleId']),
  run: async (args, { services }) => {
    const id = args.id('articleId')
    const current = await services.master.catalogItem(id)
    if (current === null) throw new ToolInputError('Diesen Artikel gibt es nicht.')
    const settings = await services.master.settings()
    const item = checked(catalogFromBody(articleBody(args.all(), current), settings?.smallBusiness ?? true))
    await services.master.updateCatalogItem(id, item)
    const isDefault = args.boolean('isDefault')
    if (isDefault !== null) await services.master.setDefaultArticle(id, isDefault)
    const archived = args.boolean('archived')
    if (archived !== null) await services.master.archiveCatalogItem(id, archived, services.now())
    return { updated: 'article', id, ...withEuro({ name: item.name, unitPriceCents: item.unitPriceCents }), archived: archived ?? current.archived, isDefault: isDefault ?? current.isDefault, page: `/erp/article?id=${id}`, message: 'Artikel gespeichert.' }
  },
}

const PRICE_FIELDS = {
  articleId: { ...ID, description: 'Artikel (id aus list_articles).' },
  customerId: { type: ['integer', 'null'], minimum: 1, description: 'Optional: nur für diesen Kunden (id aus list_customers). Ohne customerId und categoryId gilt der Preis für alle Kunden.' },
  categoryId: { type: ['integer', 'null'], minimum: 1, description: 'Optional: für alle Kunden dieser Kundenkategorie (id aus list_customer_categories); nicht zusammen mit customerId.' },
  price: { type: 'number', minimum: 0, description: 'Preis je Einheit in Euro (netto; als Kleinunternehmer ist das der Endpreis).' },
  validFrom: { ...dateSchema('Optional: gilt ab diesem Tag (einschließlich).'), type: ['string', 'null'] },
  validUntil: { ...dateSchema('Optional: Enddatum, gilt bis einschließlich diesem Tag.'), type: ['string', 'null'] },
  note: { type: 'string', maxLength: 255, description: 'Optionale Notiz, nur intern.' },
}

async function targets(services: ErpWriter): Promise<[number[], number[]]> {
  const [customers, categories] = await Promise.all([services.master.customers(), services.master.categories()])
  return [customers.map(c => c.id), categories.map(c => c.id)]
}

const addArticlePrice: DraftTool = {
  name: 'add_article_price',
  title: 'Preis in Preisliste eintragen',
  description: 'Trägt in die Preisliste eines Artikels einen abweichenden Preis ein, für alle Kunden, eine Kundenkategorie oder einen Kunden, optional mit Start- und Enddatum. '
    + 'Beim Übernehmen des Artikels in Rechnungen, Angebote, Aufträge und wiederkehrende Rechnungen schlägt das ERP dann diesen Preis vor (Kundenpreis vor Kategoriepreis vor Preis für alle).',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema(PRICE_FIELDS, ['articleId', 'price']),
  run: async (args, { services }) => {
    const articleId = args.id('articleId')
    if (await services.master.catalogItem(articleId) === null) throw new ToolInputError('Diesen Artikel gibt es nicht.')
    const body = args.all()
    const price = checked(priceFromBody({ ...body, price: germanNumber(body.price) }, ...await targets(services)))
    const id = await services.master.addPrice(articleId, price, services.now())
    return { created: 'article_price', id, articleId, ...withEuro({ unitPriceCents: price.unitPriceCents }), page: `/erp/article?id=${articleId}`, message: 'Preis gespeichert.' }
  },
}

const updateArticlePrice: DraftTool = {
  name: 'update_article_price',
  title: 'Preis in Preisliste ändern',
  description: 'Ändert einen Eintrag der Preisliste (id aus list_articles, prices[].id); nur die angegebenen Felder ändern sich, null leert ein optionales Feld.',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema({ priceId: { ...ID, description: 'Eintrag der Preisliste.' }, ...PRICE_FIELDS }, ['articleId', 'priceId']),
  run: async (args, { services }) => {
    const articleId = args.id('articleId')
    const priceId = args.id('priceId')
    const current = (await services.master.prices(articleId)).find(p => p.id === priceId)
    if (current === undefined) throw new ToolInputError('Diesen Eintrag gibt es in der Preisliste des Artikels nicht.')
    const body = args.all()
    const pick = (key: string, fallback: unknown) => (body[key] === undefined ? fallback : body[key])
    const price = checked(priceFromBody({
      customerId: pick('customerId', current.customerId), categoryId: pick('categoryId', current.categoryId), price: body.price === undefined ? priceText(current.unitPriceCents) : germanNumber(body.price),
      validFrom: pick('validFrom', current.validFrom), validUntil: pick('validUntil', current.validUntil), note: pick('note', current.note),
    }, ...await targets(services)))
    await services.master.updatePrice(articleId, priceId, price)
    return { updated: 'article_price', id: priceId, articleId, ...withEuro({ unitPriceCents: price.unitPriceCents }), validFrom: price.validFrom, validUntil: price.validUntil, message: 'Preis gespeichert.' }
  },
}

const deleteArticlePrice: DraftTool = {
  name: 'delete_article_price',
  title: 'Preis aus Preisliste löschen',
  description: 'Löscht einen Eintrag der Preisliste. Bereits geschriebene Dokumente behalten ihre Preise. Um einen Preis nur auslaufen zu lassen, besser mit update_article_price ein Enddatum setzen.',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema({ articleId: PRICE_FIELDS.articleId, priceId: { ...ID, description: 'Eintrag der Preisliste.' } }, ['articleId', 'priceId']),
  run: async (args, { services }) => {
    const articleId = args.id('articleId')
    const priceId = args.id('priceId')
    if (!await services.master.deletePrice(articleId, priceId)) throw new ToolInputError('Diesen Eintrag gibt es in der Preisliste des Artikels nicht.')
    return { deleted: 'article_price', id: priceId, articleId, message: 'Preis gelöscht.' }
  },
}

const createCustomerCategory: DraftTool = {
  name: 'create_customer_category',
  title: 'Kundenkategorie anlegen',
  description: 'Legt eine Kundenkategorie an (z. B. Privat, Verein), für Preise je Kategorie in der Preisliste. Vorher mit list_customer_categories prüfen, ob es sie schon gibt. '
    + 'Kunden ordnet der Benutzer im Cockpit zu oder create_customer beim Anlegen.',
  area: 'sales',
  writes: true,
  catalog: true,
  inputSchema: objectSchema({ name: { type: 'string', maxLength: 100, description: 'Name der Kategorie.' } }, ['name']),
  run: async (args, { services }) => {
    const category = checked(categoryFromBody(args.all()))
    if ((await services.master.categories()).some(c => c.name.toLowerCase() === category.name.toLowerCase())) throw new ToolInputError(`Die Kundenkategorie „${category.name}“ gibt es schon.`)
    const id = await services.master.saveCategory(null, category.name, services.now())
    return created('customer_category', id, '/erp/customer-categories', { name: category.name })
  },
}

export const DRAFT_TOOLS: DraftTool[] = [
  createInvoiceDraft, createCreditDraft, createSalesDraft, addTimeEntry, createCustomer, createArticle, updateArticle, addArticlePrice, updateArticlePrice, deleteArticlePrice, createCustomerCategory,
]
