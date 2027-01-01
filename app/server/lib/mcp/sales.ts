import { type Line, lineNet, openAmount, addDays, INVOICE_STATES, ORDER_STATES, QUOTE_STATES, SUBSCRIPTION_INTERVALS, UNITS } from '#shared/lib/erp'
import { customerFigures, groupBy } from '#shared/lib/masterData'
import { effectivePrice, priceFor, priceState } from '#shared/lib/prices'
import type { Choice, InvoiceSummary } from '#shared/types/erp'
import { InvoiceRepository } from '../erp/invoices'
import { erpOverview, type ErpReader, searchRecords } from '../erp/overview'
import { SalesRepository } from '../erp/sales'
import { SubscriptionRepository } from '../erp/subscriptions'
import { TimeRepository } from '../erp/timeEntries'
import { addressDiffers, checkSummary, needsVatIdCheck, VatIdCheckRepository } from '../erp/vatIdCheck'
import { dateSchema, inRange, matchesText, page, PAGING, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The read tools of the sales side (role Verkauf) and the two every user has: the overview of the
// start page and the global search. They read through the same repositories as the pages.

type SalesTool = ToolDef<ErpReader>

/** A document line with its net amount and the quantity as a number (thousandths are stored). */
function lineOut(line: Line) {
  return { ...line, quantity: line.quantityMilli / 1000, unitLabel: UNITS[line.unit] ?? line.unit, netCents: lineNet(line) }
}

function projectNames(projects: Choice[]): (id: number | null) => string | null {
  const names = new Map(projects.map(p => [p.id, p.name]))
  return id => (id === null ? null : names.get(id) ?? null)
}

const INVOICE_FILTERS = ['draft', 'open', 'overdue', 'unpaid', 'paid', 'cancelled', 'cancellation', 'correction', 'retracted'] as const

function invoiceOut(i: InvoiceSummary, project: (id: number | null) => string | null) {
  return { ...i, stateLabel: INVOICE_STATES[i.state]?.label ?? i.state, openCents: openAmount(i), projectName: project(i.projectId) }
}

export const overviewTool: SalesTool = {
  name: 'erp_overview',
  title: 'ERP-Übersicht',
  description: 'Was gerade Aufmerksamkeit braucht, wie auf der Startseite: Rechnungsentwürfe, offene und überfällige Rechnungen, offene Eingangsrechnungen, nächste wiederkehrende Rechnungen, nicht abgerechnete Zeiten. Nur die Teile, die die Rollen öffnen.',
  area: 'user',
  inputSchema: objectSchema(),
  run: async (_args, { services, user }) => withEuro(await erpOverview(services, user.roles)),
}

export const searchTool: SalesTool = {
  name: 'erp_search',
  title: 'ERP durchsuchen',
  description: 'Sucht wie die globale Suche über Kunden, Lieferanten, Artikel, Rechnungen, Angebote, Aufträge (auch ohne Angebot: kind job, id für list_signatures), Eingangsrechnungen, wiederkehrende Rechnungen, Zeiten und Projekte. Liefert Art, Titel und ID; Details dann mit dem passenden get_-Tool.',
  area: 'user',
  inputSchema: objectSchema({ query: { type: 'string', description: 'Suchbegriff, z. B. Kundenname, Rechnungsnummer oder Betrag.' } }, ['query']),
  run: async (args, { services, user }) => {
    const hits = await searchRecords(services, user.roles, args.requiredString('query'))
    // "to" is the page in the cockpit, e.g. /erp/invoice?id=3; the id is what the get_ tools take.
    return { hits: hits.map(h => ({ ...h, id: Number(/[?&]id=(\d+)/.exec(h.to)?.[1] ?? 0) || null })) }
  },
}

export const listInvoices: SalesTool = {
  name: 'list_invoices',
  title: 'Rechnungen auflisten',
  description: 'Ausgangsrechnungen mit Status, Beträgen und offenem Betrag, neueste zuerst (Entwürfe vorn). Filter nach Status, Kunde, Projekt, Rechnungsdatum und Text (Nummer, Kunde). Liefert zusätzlich die Summen der Treffer.',
  area: 'sales',
  inputSchema: objectSchema({
    state: { type: 'string', enum: [...INVOICE_FILTERS], description: 'draft = Entwurf, open = offen (noch nicht fällig), overdue = überfällig, unpaid = offen oder überfällig, paid = bezahlt, cancelled = storniert, cancellation = Stornorechnung, correction = Rechnungskorrektur.' },
    customerId: { type: 'integer', description: 'Nur Rechnungen dieses Kunden.' },
    projectId: { type: 'integer', description: 'Nur Rechnungen dieses Projekts.' },
    from: dateSchema('Rechnungsdatum ab'),
    to: dateSchema('Rechnungsdatum bis'),
    query: { type: 'string', description: 'Text in Rechnungsnummer oder Kundenname.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const state = args.oneOf('state', INVOICE_FILTERS)
    const customerId = args.int('customerId')
    const projectId = args.int('projectId')
    const from = args.date('from')
    const to = args.date('to')
    const query = args.string('query')
    const [invoices, projects] = await Promise.all([new InvoiceRepository(services.pool).list(services.today()), services.master.projects()])
    const found = invoices.filter(i => (state === null || (state === 'unpaid' ? i.state === 'open' || i.state === 'overdue' : i.state === state))
      && (customerId === null || i.customerId === customerId) && (projectId === null || i.projectId === projectId)
      && inRange(i.issueDate, from, to) && matchesText([i.number, i.customerName], query))
    const project = projectNames(projects)
    const { items, ...paging } = page(found, args)
    return withEuro({
      ...paging,
      sums: { netCents: found.reduce((s, i) => s + i.netCents, 0), grossCents: found.reduce((s, i) => s + i.grossCents, 0), openCents: found.reduce((s, i) => s + openAmount(i), 0) },
      invoices: items.map(i => invoiceOut(i, project)),
      today: services.today(),
    })
  },
}

export const getInvoice: SalesTool = {
  name: 'get_invoice',
  title: 'Rechnung anzeigen',
  description: 'Eine Rechnung mit Positionen, Zahlungen, Mahnungen, Verlauf und zugehörigen Storno- oder Korrekturrechnungen. Per ID oder Rechnungsnummer.',
  area: 'sales',
  inputSchema: objectSchema({ id: { type: 'integer', description: 'ID der Rechnung.' }, number: { type: 'string', description: 'Rechnungsnummer, z. B. R-2026-0012.' } }),
  run: async (args, { services }) => {
    const repository = new InvoiceRepository(services.pool)
    const today = services.today()
    let id = args.int('id', { min: 1 })
    const number = args.string('number')
    if (id === null) {
      if (number === null) throw new ToolInputError('Gib id oder number an.')
      id = (await repository.list(today)).find(i => i.number?.toLowerCase() === number.toLowerCase())?.id ?? null
      if (id === null) throw new ToolInputError(`Es gibt keine Rechnung mit der Nummer ${number}.`)
    }
    const [invoice, projects] = await Promise.all([repository.find(id, today), services.master.projects()])
    if (invoice === null) throw new ToolInputError(`Es gibt keine Rechnung mit der ID ${id}.`)
    // The hash chain is internal (GoBD check), not something to read.
    const { hash, ...rest } = invoice
    void hash
    return withEuro({ ...rest, stateLabel: INVOICE_STATES[invoice.state]?.label ?? invoice.state, openCents: openAmount(invoice), projectName: projectNames(projects)(invoice.projectId), lines: invoice.lines.map(lineOut) })
  },
}

const SALES_KINDS = ['quote', 'order'] as const

export const listSalesDocuments: SalesTool = {
  name: 'list_sales_documents',
  title: 'Angebote und Aufträge auflisten',
  description: 'Angebote (quote) und Auftragsbestätigungen (order) mit Status und Beträgen, neueste zuerst. Filter nach Art, Status, Kunde, Datum und Text.',
  area: 'sales',
  inputSchema: objectSchema({
    kind: { type: 'string', enum: [...SALES_KINDS], description: 'quote = Angebot, order = Auftragsbestätigung.' },
    status: { type: 'string', enum: ['draft', 'sent', 'accepted', 'rejected', 'invoiced'], description: 'draft = Entwurf, sent = ausgestellt/bestätigt, accepted/rejected = Angebot angenommen/abgelehnt, invoiced = Auftrag abgerechnet.' },
    customerId: { type: 'integer', description: 'Nur Belege dieses Kunden.' },
    from: dateSchema('Belegdatum ab'),
    to: dateSchema('Belegdatum bis'),
    query: { type: 'string', description: 'Text in Nummer, Kunde oder Notiz.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const kind = args.oneOf('kind', SALES_KINDS)
    const status = args.oneOf('status', ['draft', 'sent', 'accepted', 'rejected', 'invoiced'] as const)
    const customerId = args.int('customerId')
    const from = args.date('from')
    const to = args.date('to')
    const query = args.string('query')
    const documents = (await new SalesRepository(services.pool).list()).filter(d => (kind === null || d.kind === kind) && (status === null || d.status === status)
      && (customerId === null || d.customerId === customerId) && inRange(d.issueDate, from, to) && matchesText([d.number, d.customerName, d.note], query))
    const { items, ...paging } = page(documents, args)
    return withEuro({ ...paging, documents: items.map(d => ({ ...d, statusLabel: (d.kind === 'quote' ? QUOTE_STATES : ORDER_STATES)[d.status] ?? d.status })) })
  },
}

export const getSalesDocument: SalesTool = {
  name: 'get_sales_document',
  title: 'Angebot oder Auftrag anzeigen',
  description: 'Ein Angebot oder eine Auftragsbestätigung mit allen Positionen.',
  area: 'sales',
  inputSchema: objectSchema({ id: { type: 'integer', description: 'ID des Belegs.' } }, ['id']),
  run: async (args, { services }) => {
    const document = await new SalesRepository(services.pool).find(args.id('id'))
    if (document === null) throw new ToolInputError('Diesen Beleg gibt es nicht.')
    return withEuro({ ...document, statusLabel: (document.kind === 'quote' ? QUOTE_STATES : ORDER_STATES)[document.status] ?? document.status, lines: document.lines.map(lineOut) })
  },
}

export const listSubscriptions: SalesTool = {
  name: 'list_subscriptions',
  title: 'Wiederkehrende Rechnungen auflisten',
  description: 'Wiederkehrende Rechnungen (Abos, Wartungsverträge) mit Rhythmus, nächstem Termin, Ende und Positionen. free = true heißt „kostenlos und unbefristet“: '
    + 'die Leistung läuft ohne Ende weiter, es werden keine Rechnungen erzeugt. Standardmäßig nur aktive.',
  area: 'sales',
  inputSchema: objectSchema({
    includeInactive: { type: 'boolean', description: 'Auch beendete oder pausierte anzeigen.' },
    customerId: { type: 'integer', description: 'Nur die dieses Kunden.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const all = args.boolean('includeInactive') === true
    const customerId = args.int('customerId')
    const list = (await new SubscriptionRepository(services.pool).list()).filter(s => (all || s.active) && (customerId === null || s.customerId === customerId))
    const { items, ...paging } = page(list, args)
    return withEuro({
      ...paging,
      subscriptions: items.map(s => ({ ...s, intervalLabel: SUBSCRIPTION_INTERVALS[s.intervalMonths] ?? `alle ${s.intervalMonths} Monate`, lines: s.lines.map(lineOut), netCents: s.lines.reduce((sum, l) => sum + lineNet(l), 0) })),
    })
  },
}

export const listCustomers: SalesTool = {
  name: 'list_customers',
  title: 'Kunden auflisten',
  description: 'Kunden mit Adresse, Sprache und Kennzahlen (Anzahl Rechnungen, offener und überfälliger Betrag, letzte Rechnung). Standardmäßig ohne archivierte.',
  area: 'sales',
  inputSchema: objectSchema({
    query: { type: 'string', description: 'Text in Name, Ansprechpartner, Ort, E-Mail oder Notiz.' },
    includeArchived: { type: 'boolean', description: 'Auch archivierte Kunden.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const query = args.string('query')
    const archived = args.boolean('includeArchived') === true
    const [customers, invoices, projects, categories] = await Promise.all([
      services.master.customers(), new InvoiceRepository(services.pool).list(services.today()), services.master.projects(), services.master.categories(),
    ])
    const byCustomer = groupBy(invoices, i => i.customerId)
    const categoryName = (id: number | null) => categories.find(k => k.id === id)?.name ?? null
    const project = projectNames(projects)
    const found = customers.filter(c => (archived || !c.archived) && matchesText([c.name, c.contactName, c.city, c.email, c.note], query))
    const { items, ...paging } = page(found, args)
    return withEuro({ ...paging, customers: items.map(c => ({ ...c, projectName: project(c.projectId), categoryName: categoryName(c.categoryId), figures: customerFigures(byCustomer.get(c.id) ?? []) })) })
  },
}

export const getCustomer: SalesTool = {
  name: 'get_customer',
  title: 'Kunde anzeigen',
  description: 'Ein Kunde mit Kennzahlen, seinen Rechnungen, Angeboten/Aufträgen, wiederkehrenden Rechnungen und den Prüfungen seiner EU-USt-IdNr. beim BZSt '
    + '(vatChecks, neueste zuerst; vatCheckable: ob seine USt-IdNr. geprüft werden kann). Prüfen selbst geht im Cockpit oder beim Fertigstellen einer Rechnung.',
  area: 'sales',
  inputSchema: objectSchema({ id: { type: 'integer', description: 'ID des Kunden.' } }, ['id']),
  run: async (args, { services }) => {
    const id = args.id('id')
    const customer = await services.master.customer(id)
    if (customer === null) throw new ToolInputError('Diesen Kunden gibt es nicht.')
    const [invoices, documents, subscriptions, projects, vatChecks] = await Promise.all([
      new InvoiceRepository(services.pool).list(services.today()), new SalesRepository(services.pool).list(),
      new SubscriptionRepository(services.pool).list(), services.master.projects(), new VatIdCheckRepository(services.pool).forCustomer(id),
    ])
    const own = invoices.filter(i => i.customerId === id)
    const project = projectNames(projects)
    return withEuro({
      ...customer,
      projectName: project(customer.projectId),
      figures: customerFigures(own),
      invoices: own.map(i => ({ id: i.id, number: i.number, state: i.state, issueDate: i.issueDate, dueDate: i.dueDate, grossCents: i.grossCents, openCents: openAmount(i) })),
      salesDocuments: documents.filter(d => d.customerId === id).map(d => ({ id: d.id, kind: d.kind, number: d.number, status: d.status, issueDate: d.issueDate, grossCents: d.grossCents })),
      subscriptions: subscriptions.filter(s => s.customerId === id).map(s => ({ id: s.id, name: s.name, active: s.active, free: s.free, intervalMonths: s.intervalMonths, nextDate: s.nextDate })),
      vatChecks: vatChecks.map(c => ({ ...c, summary: checkSummary(c), addressDiffers: addressDiffers(c) })),
      vatCheckable: needsVatIdCheck(customer),
    })
  },
}

export const listArticles: SalesTool = {
  name: 'list_articles',
  title: 'Artikel auflisten',
  description: 'Die Artikel (Leistungen und Produkte) mit Einheit, Preis, Umsatzsteuersatz, Abrechnungsrhythmus und Preisliste (abweichende Preise für alle oder einen Kunden, optional mit Start- und Enddatum). '
    + 'Mit customerId und/oder date steht in effectivePriceCents der Preis, den das ERP für diesen Kunden an diesem Tag vorschlägt. Standardmäßig ohne archivierte.',
  area: 'sales',
  inputSchema: objectSchema({
    query: { type: 'string', description: 'Text in Name oder Beschreibung.' },
    includeArchived: { type: 'boolean', description: 'Auch archivierte Artikel.' },
    customerId: { type: 'integer', minimum: 1, description: 'Optional: Kunde (id aus list_customers), für dessen Preis.' },
    date: dateSchema('Optional: Tag, für den der Preis gelten soll (Standard: heute).'),
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const query = args.string('query')
    const archived = args.boolean('includeArchived') === true
    const customerId = args.int('customerId', { min: 1 })
    const day = args.date('date') ?? services.today()
    const [catalog, customers] = await Promise.all([services.master.catalogWithPrices(), services.master.customers()])
    const found = catalog.filter(a => (archived || !a.archived) && matchesText([a.name, a.description], query))
    // The customer's category decides category prices (shared/lib/prices.ts).
    const customer = customerId === null ? null : priceFor(customerId, customers)
    const { items, ...paging } = page(found, args)
    return withEuro({
      ...paging,
      priceDate: day,
      articles: items.map((a) => {
        const effective = effectivePrice(a, a.prices ?? [], customer, day)
        return {
          ...a,
          unitLabel: UNITS[a.unit] ?? a.unit,
          intervalLabel: a.intervalMonths === null ? null : SUBSCRIPTION_INTERVALS[a.intervalMonths] ?? null,
          effectivePriceCents: effective.unitPriceCents,
          effectivePriceSource: effective.source,
          prices: (a.prices ?? []).map(p => ({ ...p, state: priceState(p, day) })),
        }
      }),
    })
  },
}

export const listTimeEntries: SalesTool = {
  name: 'list_time_entries',
  title: 'Zeiten auflisten',
  description: 'Erfasste Zeiten und Leistungen mit Kunde, Projekt, Menge, Preis und ob sie schon abgerechnet sind, neueste zuerst. Standardmäßig die letzten 365 Tage. Liefert die Summe der Stunden und des Nettowerts.',
  area: 'sales',
  inputSchema: objectSchema({
    from: dateSchema('Arbeitstag ab (Standard: vor 365 Tagen)'),
    to: dateSchema('Arbeitstag bis'),
    customerId: { type: 'integer', description: 'Nur Zeiten dieses Kunden.' },
    projectId: { type: 'integer', description: 'Nur Zeiten dieses Projekts.' },
    billed: { type: 'boolean', description: 'true = nur abgerechnete, false = nur noch nicht abgerechnete.' },
    query: { type: 'string', description: 'Text in der Beschreibung.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const from = args.date('from') ?? addDays(services.today(), -365)
    const to = args.date('to')
    const customerId = args.int('customerId')
    const projectId = args.int('projectId')
    const billed = args.boolean('billed')
    const query = args.string('query')
    const [entries, projects] = await Promise.all([new TimeRepository(services.pool).list(from), services.master.projects()])
    const found = entries.filter(t => inRange(t.workDate, from, to) && (customerId === null || t.customerId === customerId)
      && (projectId === null || t.projectId === projectId) && (billed === null || (t.invoiceId !== null) === billed) && matchesText([t.articleName, t.description, t.customerName], query))
    const project = projectNames(projects)
    const net = (t: { quantityMilli: number, unitPriceCents: number }) => lineNet(t)
    const { items, ...paging } = page(found, args)
    return withEuro({
      ...paging,
      sums: { hours: found.filter(t => t.unit === 'HUR').reduce((s, t) => s + t.quantityMilli, 0) / 1000, netCents: found.reduce((s, t) => s + net(t), 0) },
      entries: items.map(t => ({ ...t, quantity: t.quantityMilli / 1000, unitLabel: UNITS[t.unit] ?? t.unit, netCents: net(t), projectName: project(t.projectId) })),
    })
  },
}

export const listProjects: SalesTool = {
  name: 'list_projects',
  title: 'Projekte auflisten',
  description: 'Die Projekte mit ID und Name, um nach projectId zu filtern.',
  area: 'user',
  inputSchema: objectSchema(),
  run: async (_args, { services }) => ({ projects: await services.master.projects() }),
}

export const listCustomerCategories: SalesTool = {
  name: 'list_customer_categories',
  title: 'Kundenkategorien auflisten',
  description: 'Die Kundenkategorien (z. B. Privat, Verein) mit der Zahl ihrer aktiven Kunden. Die Preisliste eines Artikels kann Preise je Kategorie haben (Kundenpreis vor Kategoriepreis vor Preis für alle).',
  area: 'sales',
  inputSchema: objectSchema({ includeArchived: { type: 'boolean', description: 'Auch archivierte Kategorien.' } }),
  run: async (args, { services }) => {
    const archived = args.boolean('includeArchived') === true
    const [categories, customers] = await Promise.all([services.master.categories(), services.master.customers(false)])
    return {
      categories: categories.filter(c => archived || !c.archived).map(c => ({ ...c, customers: customers.filter(x => x.categoryId === c.id).length })),
    }
  },
}

export const SALES_TOOLS: SalesTool[] = [overviewTool, searchTool, listProjects, listInvoices, getInvoice, listSalesDocuments, getSalesDocument, listSubscriptions, listCustomers, getCustomer, listCustomerCategories, listArticles, listTimeEntries]
