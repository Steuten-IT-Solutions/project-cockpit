import { addMonths, currencyText, euroPending, INCOMING_CATEGORIES, originalGross, pendingEuros, type PendingEuro } from '#shared/lib/erp'
import { expenseSummary, recurringCosts } from '#shared/lib/expenses'
import { emptyFilter, matchesIncoming } from '#shared/lib/incomingFilter'
import { groupBy, supplierFigures } from '#shared/lib/masterData'
import type { IncomingInvoice } from '#shared/types/erp'
import { expenseRows } from '../erp/expenses'
import { DESCRIPTION_LENGTH, descriptionsFromBody } from '../erp/forms'
import { IncomingRepository } from '../erp/incoming'
import type { ErpReader } from '../erp/overview'
import { yearReport } from '../erp/reports'
import { centsNamed, dateSchema, page, PAGING, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The read tools of the purchasing side (role Einkauf: incoming invoices, suppliers, costs) and
// of super (the year report and the company data).

type ErpTool = ToolDef<ErpReader>

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

/** Amounts for Claude: null instead of 0 while the euros are unknown, and the original amount as text. */
function euroAmounts(i: IncomingInvoice) {
  const pending = euroPending(i)
  return {
    netCents: pending ? null : i.netCents, taxCents: pending ? null : i.taxCents, grossCents: pending ? null : i.grossCents,
    euroAmountMissing: pending, originalGross: i.currency === 'EUR' ? null : currencyText(originalGross(i), i.currency),
  }
}

/** The original amounts are in the invoice's currency: named so that withEuro adds no "€" to them. */
const pendingOut = (list: PendingEuro[]) => list.map(({ cents, currency, ...p }) => ({ ...p, amount: currencyText(cents, currency) }))

const PENDING_NOTE = ' Rechnungen in Fremdwährung, die noch nicht abgebucht sind, haben keinen Euro-Betrag und fehlen in den Summen; sie stehen unter missingEuroAmount.'

function incomingOut(i: IncomingInvoice, projects: Map<number, string>) {
  // The amounts in the invoice's currency as text: as "…Cents" withEuro would call them euros.
  const { originalNetCents, originalTaxCents, ...rest } = i
  return {
    ...rest,
    ...euroAmounts(i),
    originalNet: originalNetCents === null ? null : currencyText(originalNetCents, i.currency),
    originalTax: originalTaxCents === null ? null : currencyText(originalTaxCents, i.currency),
    categoryLabel: INCOMING_CATEGORIES[i.category] ?? i.category,
    projects: i.projects.map(p => ({ ...p, name: projects.get(p.projectId) ?? null, sharePercent: p.shareBp / 100 })),
  }
}

async function projectMap(erp: ErpReader): Promise<Map<number, string>> {
  return new Map((await erp.master.projects()).map(p => [p.id, p.name]))
}

/** The year of a "year" argument: this year if missing, refused outside 2000 to next year. */
function yearArg(year: number | null, today: string): number {
  const current = Number(today.slice(0, 4))
  const value = year ?? current
  if (value < 2000 || value > current + 1) throw new ToolInputError(`year muss zwischen 2000 und ${current + 1} liegen.`)
  return value
}

export const listIncoming: ErpTool = {
  name: 'list_incoming_invoices',
  title: 'Eingangsrechnungen auflisten',
  description: 'Eingangsrechnungen und Gutschriften von Lieferanten mit Beträgen, Kategorie, Projekten und Zahlstatus, neueste zuerst. Filter wie auf der Seite: Status, Art, Lieferant, Kategorie, Projekt, Rechnungsdatum, Text (Lieferant, Nummer, was gekauft wurde, Notiz, Dateiname, Betrag). Liefert die Summen der Treffer. description = was gekauft wurde; null = noch nicht eingetragen (describe_incoming_invoices).' + PENDING_NOTE,
  area: 'purchasing',
  inputSchema: objectSchema({
    status: { type: 'string', enum: ['all', 'open', 'paid', 'discarded'], description: 'Standard all. open = noch zu zahlen, paid = bezahlt, discarded = verworfen.' },
    kind: { type: 'string', enum: ['all', 'invoice', 'credit'], description: 'invoice = Rechnung, credit = Gutschrift/Erstattung.' },
    supplierId: { type: 'integer', description: 'Nur dieser Lieferant.' },
    category: { type: 'string', enum: Object.keys(INCOMING_CATEGORIES), description: `Kategorie: ${Object.entries(INCOMING_CATEGORIES).map(([k, v]) => `${k} = ${v}`).join(', ')}.` },
    projectId: { type: 'integer', description: 'Nur Rechnungen mit Anteil an diesem Projekt.' },
    from: dateSchema('Rechnungsdatum ab'),
    to: dateSchema('Rechnungsdatum bis'),
    query: { type: 'string', description: 'Text, z. B. "anthropic 2026" oder ein Betrag wie "23,80".' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const filter = {
      ...emptyFilter(),
      status: args.oneOf('status', ['all', 'open', 'paid', 'discarded'] as const) ?? 'all',
      kind: args.oneOf('kind', ['all', 'invoice', 'credit'] as const) ?? 'all',
      supplierId: String(args.int('supplierId') ?? ''),
      category: args.oneOf('category', Object.keys(INCOMING_CATEGORIES)) ?? '',
      projectId: String(args.int('projectId') ?? ''),
      from: args.date('from') ?? '',
      to: args.date('to') ?? '',
      query: args.string('query') ?? '',
    }
    const [invoices, projects] = await Promise.all([new IncomingRepository(services.pool).list(), projectMap(services)])
    const found = invoices.filter(i => matchesIncoming(i, filter))
    // Credit notes lower the sums, as on the page.
    const signed = (i: IncomingInvoice, cents: number) => (i.kind === 'credit' ? -cents : cents)
    const { items, ...paging } = page(found, args)
    return withEuro({
      ...paging,
      sums: { netCents: found.reduce((s, i) => s + signed(i, i.netCents), 0), grossCents: found.reduce((s, i) => s + signed(i, i.grossCents), 0) },
      missingEuroAmount: pendingOut(pendingEuros(found)),
      invoices: items.map(i => incomingOut(i, projects)),
    })
  },
}

export const getIncoming: ErpTool = {
  name: 'get_incoming_invoice',
  title: 'Eingangsrechnung anzeigen',
  description: 'Eine Eingangsrechnung oder Gutschrift mit allen Angaben. Warnt, wenn die IBAN von früheren Rechnungen des Lieferanten abweicht. Den Beleg selbst liefert get_document.',
  area: 'purchasing',
  inputSchema: objectSchema({ id: { type: 'integer', description: 'ID der Eingangsrechnung.' } }, ['id']),
  run: async (args, { services }) => {
    const repository = new IncomingRepository(services.pool)
    const invoice = await repository.find(args.id('id'))
    if (invoice === null) throw new ToolInputError('Diese Eingangsrechnung gibt es nicht.')
    const [otherIbans, projects] = await Promise.all([repository.otherIbans(invoice), projectMap(services)])
    return withEuro({ ...incomingOut(invoice, projects), otherIbansOfSupplier: otherIbans })
  },
}

/** Fills in what was bought where nobody said it yet; needs the right to write (erp:draft). */
export const describeIncoming: ErpTool = {
  name: 'describe_incoming_invoices',
  title: 'Eintragen, was gekauft wurde',
  description: 'Trägt bei Eingangsrechnungen ein, was gekauft wurde (description), kurz und wie auf dem Beleg, z. B. "Claude Max" oder "Schreibtisch E7 Pro, Tischplatte". '
    + 'Füllt nur, was fehlt; eine vorhandene Angabe bleibt stehen. Vorher den Beleg lesen (get_document) statt zu raten, und dem Benutzer die Vorschläge zeigen.',
  area: 'purchasing',
  writes: true,
  inputSchema: objectSchema({
    invoices: {
      type: 'array', minItems: 1, maxItems: 200, description: 'Je Eingangsrechnung id und description.',
      items: objectSchema({
        id: { type: 'integer', minimum: 1, description: 'ID der Eingangsrechnung.' },
        description: { type: 'string', maxLength: DESCRIPTION_LENGTH, description: 'Was gekauft wurde.' },
      }, ['id', 'description']),
    },
  }, ['invoices']),
  run: async (args, { services }) => {
    const list = descriptionsFromBody(args.all().invoices)
    if (typeof list === 'string') throw new ToolInputError(list)
    return { updated: await new IncomingRepository(services.pool).describe(list), page: '/erp/incoming' }
  },
}

export const listSuppliers: ErpTool = {
  name: 'list_suppliers',
  title: 'Lieferanten auflisten',
  description: 'Lieferanten mit Adresse, IBAN und Kennzahlen (Anzahl Rechnungen, offener und überfälliger Betrag, letzte Rechnung).',
  area: 'purchasing',
  inputSchema: objectSchema({ query: { type: 'string', description: 'Text in Name, Ort, E-Mail oder Notiz.' }, ...PAGING }),
  run: async (args, { services }) => {
    const query = args.string('query')?.toLocaleLowerCase('de') ?? null
    const repository = new IncomingRepository(services.pool)
    const [suppliers, invoices] = await Promise.all([repository.suppliers(), repository.list()])
    const bySupplier = groupBy(invoices, i => i.supplierId)
    const found = suppliers.filter(s => query === null || query.split(/\s+/).every(w => [s.name, s.city, s.email, s.note].join(' ').toLocaleLowerCase('de').includes(w)))
    const { items, ...paging } = page(found, args)
    return withEuro({ ...paging, suppliers: items.map(s => ({ ...s, figures: supplierFigures(bySupplier.get(s.id) ?? [], services.today()) })) })
  },
}

export const getSupplier: ErpTool = {
  name: 'get_supplier',
  title: 'Lieferant anzeigen',
  description: 'Ein Lieferant mit Kennzahlen und seinen Eingangsrechnungen.',
  area: 'purchasing',
  inputSchema: objectSchema({ id: { type: 'integer', description: 'ID des Lieferanten.' } }, ['id']),
  run: async (args, { services }) => {
    const id = args.id('id')
    const repository = new IncomingRepository(services.pool)
    const supplier = await repository.supplier(id)
    if (supplier === null) throw new ToolInputError('Diesen Lieferanten gibt es nicht.')
    const own = (await repository.list()).filter(i => i.supplierId === id)
    return withEuro({
      ...supplier,
      figures: supplierFigures(own, services.today()),
      invoices: own.map(i => ({ id: i.id, kind: i.kind, number: i.number, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, ...euroAmounts(i), category: i.category })),
    })
  },
}

export const getCosts: ErpTool = {
  name: 'get_costs',
  title: 'Kosten eines Jahres',
  description: 'Die Kosten eines Jahres aus den Eingangsrechnungen wie auf der Seite „Kosten“: Summe, je Monat, je Kategorie, Lieferant und Projekt, dazu die erkannten laufenden Kosten (Abos) mit nächstem Termin. Kleinunternehmer rechnen brutto.' + PENDING_NOTE,
  area: 'purchasing',
  inputSchema: objectSchema({ year: { type: 'integer', description: 'Jahr, Standard: das aktuelle.' } }),
  run: async (args, { services }) => {
    const today = services.today()
    const year = yearArg(args.int('year'), today)
    // Recurring costs look at the last two years and a bit (a yearly invoice needs two), like the page.
    const recurringFrom = addMonths(today, -26)
    const yearFrom = `${year}-01-01`
    const [rows, settings] = await Promise.all([expenseRows(services.pool, yearFrom < recurringFrom ? yearFrom : recurringFrom), services.master.settings()])
    const smallBusiness = settings?.smallBusiness ?? true
    const summary = expenseSummary(rows.filter(r => r.issueDate.startsWith(`${year}-`)), smallBusiness, INCOMING_CATEGORIES)
    return withEuro({
      year,
      grossAmounts: smallBusiness,
      totalCents: summary.total,
      missingEuroAmount: pendingOut(summary.pending),
      months: summary.months.map((cents, i) => ({ month: MONTHS[i], cents })),
      byCategory: summary.byCategory,
      bySupplier: summary.bySupplier,
      byProject: summary.byProject.map(p => (p.key === '' ? { ...p, label: 'Ohne Projekt' } : p)),
      recurring: recurringCosts(rows.filter(r => r.issueDate >= recurringFrom), smallBusiness, today),
    })
  },
}

const REPORT_CENTS = new Set(['invoiced', 'received', 'expensesPaid', 'expensesInvoiced', 'net', 'revenue', 'expenses', 'gross', 'invoicedNet', 'invoicedTax',
  'paymentDifferences', 'openReceivables', 'openPayables', 'previousYearReceived', 'currentYearReceived', 'previousYear', 'currentYear'])

export const getReport: ErpTool = {
  name: 'get_report',
  title: 'Jahresauswertung',
  description: 'Die Auswertung eines Jahres wie auf der Seite „Auswertung“: Umsatz (Rechnungsdatum) und Zahlungseingänge (Zuflussprinzip) je Monat, Ausgaben, Umsatz je Kunde und Projekt, Ausgaben je Kategorie, offene Forderungen und Verbindlichkeiten, Grenzen der Kleinunternehmerregelung (§ 19 UStG).' + PENDING_NOTE,
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', description: 'Jahr, Standard: das aktuelle.' } }),
  run: async (args, { services }) => {
    const year = yearArg(args.int('year'), services.today())
    const smallBusiness = (await services.master.settings())?.smallBusiness ?? true
    const { pending, ...report } = await yearReport(services.pool, year, smallBusiness)
    return withEuro(centsNamed({ ...report, missingEuroAmount: pendingOut(pending), months: report.months.map(m => ({ ...m, monthName: MONTHS[m.month - 1] })) }, REPORT_CENTS))
  },
}

export const getCompany: ErpTool = {
  name: 'get_company_settings',
  title: 'Firmendaten',
  description: 'Die Firmendaten aus den Einstellungen: Name, Anschrift, Kontakt, Steuernummer, USt-IdNr., Bankverbindung, Kleinunternehmerregelung, Zahlungsziel.',
  area: 'super',
  inputSchema: objectSchema(),
  run: async (_args, { services }) => {
    const s = await services.master.settings()
    if (s === null) return { configured: false }
    return {
      configured: true, name: s.name, ownerName: s.ownerName, contactName: s.contactName, street: s.street, postcode: s.postcode, city: s.city, country: s.country,
      email: s.email, phone: s.phone, website: s.website, taxNumber: s.taxNumber, vatId: s.vatId, iban: s.iban, bic: s.bic, bankName: s.bankName,
      smallBusiness: s.smallBusiness, paymentDays: s.paymentDays, exemptionReason: s.exemptionReason,
    }
  },
}

export const PURCHASING_TOOLS: ErpTool[] = [listIncoming, getIncoming, describeIncoming, listSuppliers, getSupplier, getCosts, getReport, getCompany]
