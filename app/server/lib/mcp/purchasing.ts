import { addMonths, CURRENCIES, currencyText, euroPending, INCOMING_CATEGORIES, originalGross, pendingEuros, type PendingEuro, priceText } from '#shared/lib/erp'
import { expenseSummary, recurringCosts } from '#shared/lib/expenses'
import { emptyFilter, matchesIncoming } from '#shared/lib/incomingFilter'
import { groupBy, supplierFigures } from '#shared/lib/masterData'
import type { IncomingInvoice } from '#shared/types/erp'
import { expenseRows } from '../erp/expenses'
import { DESCRIPTION_LENGTH, descriptionsFromBody, incomingFromBody } from '../erp/forms'
import { IncomingRepository } from '../erp/incoming'
import { InvoiceError } from '../erp/invoices'
import { MailFileRepository } from '../erp/mailbox'
import type { ErpReader } from '../erp/overview'
import { yearReport } from '../erp/reports'
import type { ErpWriter } from './drafts'
import { centsNamed, dateSchema, page, PAGING, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The read tools of the purchasing side (role Einkauf: incoming invoices, suppliers, costs) and
// of super (the year report and the company data).

type ErpTool = ToolDef<ErpReader>
/** Tools that change invoices also need the time of the change. */
type ErpWriteTool = ToolDef<ErpWriter>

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

/** An amount argument in euros (a number like 6.27) in cents; null when it was not given. */
function centsArg(raw: Record<string, unknown>, name: string): number | null {
  const value = raw[name]
  if (value === undefined || value === null) return null
  // Rounding must not hide a wrong amount: 6.275 is refused instead of becoming 6.28.
  const cents = typeof value === 'number' ? Math.round(value * 100) : Number.NaN
  if (!Number.isFinite(cents) || cents < 0 || Math.abs((value as number) * 100 - cents) > 1e-6) throw new ToolInputError(`${name} muss ein Betrag mit höchstens zwei Nachkommastellen sein, z. B. 6.27.`)
  return cents
}

/** The repository's refusals (InvoiceError) are written for the user, so Claude gets them as they are. */
async function readable<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  }
  catch (e) {
    if (e instanceof InvoiceError) throw new ToolInputError(e.message)
    throw e
  }
}

/** The invoice a changing tool works on; a discarded one is only kept as proof and stays as it is. */
async function editable(repository: IncomingRepository, id: number): Promise<IncomingInvoice> {
  const invoice = await repository.find(id)
  if (invoice === null) throw new ToolInputError('Diese Eingangsrechnung gibt es nicht.')
  if (invoice.status === 'discarded') throw new ToolInputError('Verworfene Rechnungen können nicht geändert werden.')
  return invoice
}

const PROJECT_SHARES = {
  type: 'array', maxItems: 20, description: 'Optional: Zuordnung zu Projekten. Die Anteile ergeben zusammen 100.',
  items: objectSchema({ projectId: { type: 'integer', description: 'ID aus list_projects.' }, share: { type: 'number', description: 'Anteil in Prozent, z. B. 33.33.' } }, ['projectId', 'share']),
}

/** Project shares as the forms expect them: the percentage as German text. */
const sharesToForm = (shares: Record<string, unknown>[]) => shares.map(p => ({ projectId: p?.projectId, share: String(p?.share ?? '').replace('.', ',') }))

const EDITABLE = ['number', 'description', 'issueDate', 'dueDate', 'category', 'note', 'projects'] as const

/**
 * Corrects the details of an invoice, like the form on its page: what is not given stays, and the
 * whole goes through the form's checks. The IBAN has no field here on purpose: a text in a
 * document must not be able to redirect a payment through Claude.
 */
export const updateIncoming: ErpWriteTool = {
  name: 'update_incoming_invoice',
  title: 'Eingangsrechnung ändern',
  description: 'Ändert Angaben einer erfassten Eingangsrechnung oder Gutschrift; was du nicht angibst, bleibt. Die Werte müssen auf dem Beleg stehen (get_document) oder vom Benutzer kommen. '
    + 'Zeig dem Benutzer vorher alt und neu. Wurde nur ein anderer Betrag gezahlt als auf der Rechnung steht (Rabatt, Bankgebühr), ändere nicht net/tax, sondern nimm set_incoming_payment. '
    + 'IBAN, Lieferant, Art, Währung und Verwerfen gehen nur im Cockpit.',
  area: 'purchasing',
  writes: true,
  changes: true,
  inputSchema: objectSchema({
    id: { type: 'integer', minimum: 1, description: 'ID der Eingangsrechnung.' },
    number: { type: 'string', maxLength: 60, description: 'Rechnungsnummer des Lieferanten.' },
    description: { type: 'string', maxLength: DESCRIPTION_LENGTH, description: 'Was gekauft wurde; "" leert das Feld.' },
    issueDate: dateSchema('Rechnungsdatum'),
    dueDate: { type: 'string', description: 'Fällig am (JJJJ-MM-TT); "" leert das Feld.' },
    net: { type: 'number', minimum: 0, description: 'Netto laut Beleg, in der Währung der Rechnung, z. B. 5.55.' },
    tax: { type: 'number', minimum: 0, description: 'Umsatzsteuer laut Beleg, in der Währung der Rechnung.' },
    euroGross: { type: 'number', minimum: 0, description: 'Nur bei Fremdwährung: Gesamtbetrag in Euro.' },
    category: { type: 'string', enum: Object.keys(INCOMING_CATEGORIES), description: 'Kategorie.' },
    note: { type: 'string', maxLength: 500, description: 'Notiz; "" leert das Feld.' },
    projects: { ...PROJECT_SHARES, description: 'Ersetzt die Projektzuordnung; [] entfernt sie. Die Anteile ergeben zusammen 100.' },
  }, ['id']),
  run: async (args, { services }) => {
    const repository = new IncomingRepository(services.pool)
    const before = await editable(repository, args.id('id'))
    const raw = args.all()
    const [net, tax, euroGross] = [centsArg(raw, 'net'), centsArg(raw, 'tax'), centsArg(raw, 'euroGross')]
    const given = EDITABLE.filter(k => raw[k] !== undefined && raw[k] !== null)
    if (given.length === 0 && net === null && tax === null && euroGross === null) throw new ToolInputError('Bitte mindestens eine Angabe nennen, die geändert werden soll.')
    if (euroGross !== null && before.currency === 'EUR') throw new ToolInputError('euroGross gibt es nur bei Rechnungen in Fremdwährung; nimm net und tax.')
    for (const key of given) {
      if (key === 'projects' ? !Array.isArray(raw[key]) : typeof raw[key] !== 'string') throw new ToolInputError(`${key} hat die falsche Form.`)
    }
    // The stored invoice as its form shows it (an invoice in another currency in its own amounts),
    // with the given values on top.
    const shares = given.includes('projects') ? raw.projects as Record<string, unknown>[] : before.projects.map(p => ({ projectId: p.projectId, share: p.shareBp / 100 }))
    const known = euroPending(before) ? null : before.grossCents
    const values = incomingFromBody({
      number: before.number, description: before.description, issueDate: before.issueDate, dueDate: before.dueDate, category: before.category, note: before.note,
      ...Object.fromEntries(given.map(k => [k, raw[k]])),
      net: priceText(net ?? before.originalNetCents ?? before.netCents),
      tax: priceText(tax ?? before.originalTaxCents ?? before.taxCents),
      euroGross: euroGross === null && known === null ? '' : priceText(euroGross ?? known!),
      currency: before.currency, kind: before.kind, relatedId: before.relatedId, iban: before.iban,
      projects: sharesToForm(shares),
    }, [...(await services.master.projects()).map(p => p.id), ...before.projects.map(p => p.projectId)])
    if (typeof values === 'string') throw new ToolInputError(values)
    if (!await readable(() => repository.update(before.id, values, services.now()))) throw new ToolInputError('Verworfene Rechnungen können nicht geändert werden.')
    const [after, projects] = [await repository.find(before.id), await projectMap(services)]
    return withEuro({ before: incomingOut(before, projects), after: incomingOut(after!, projects), page: `/erp/incoming-invoice?id=${before.id}` })
  },
}

/** Marks an invoice as paid, corrects its payment or opens it again, like the buttons on its page. */
export const setIncomingPayment: ErpWriteTool = {
  name: 'set_incoming_payment',
  title: 'Zahlung einer Eingangsrechnung eintragen oder ändern',
  description: 'Vermerkt, wann, mit welchem Betrag und von welchem Konto eine Eingangsrechnung bezahlt (Gutschrift: erstattet) wurde, oder ändert das; überweist kein Geld. Bei einer schon bezahlten Rechnung bleibt, was du nicht angibst. '
    + 'amount nur, wenn der gezahlte Betrag von der Rechnung abweicht (Rabatt, Bankgebühr) oder bei Fremdwährung; mit diesem Betrag rechnet die EÜR. '
    + 'Tag, Betrag und Konto nie raten: Sie stehen auf dem Beleg oder der Benutzer nennt sie. Zeig ihm vorher alt und neu. Ist eine Buchung vom Kontoauszug zugeordnet, geht es nur im Cockpit.',
  area: 'purchasing',
  writes: true,
  changes: true,
  inputSchema: objectSchema({
    id: { type: 'integer', minimum: 1, description: 'ID der Eingangsrechnung.' },
    paid: { type: 'boolean', description: 'false setzt die Rechnung wieder auf offen und entfernt Tag, Betrag und Konto. Standard: true.' },
    paidOn: dateSchema('Tag der Zahlung; nötig, wenn die Rechnung noch offen ist'),
    amount: { type: 'number', exclusiveMinimum: 0, description: 'Tatsächlich gezahlter Betrag in Euro, z. B. 6.27. Gleich dem Rechnungsbetrag = keine Abweichung.' },
    paidFrom: { type: 'string', enum: ['business', 'private'], description: 'business = Geschäftskonto, private = Privatkonto (Einlage); nötig, wenn noch nicht bekannt.' },
  }, ['id']),
  run: async (args, { services }) => {
    const repository = new IncomingRepository(services.pool)
    const before = await editable(repository, args.id('id'))
    const amount = centsArg(args.all(), 'amount')
    if (amount === 0) throw new ToolInputError('amount darf nicht 0 sein.')
    const [givenDay, givenFrom] = [args.date('paidOn'), args.oneOf('paidFrom', ['business', 'private'] as const)]
    if (args.boolean('paid') === false) {
      if (amount !== null || givenDay !== null || givenFrom !== null) throw new ToolInputError('Mit paid = false gibt es keinen Tag, Betrag oder Konto.')
      await readable(() => repository.setPaid(before.id, null, services.now()))
    }
    else {
      const paidOn = givenDay ?? before.paidOn
      const paidFrom = givenFrom ?? before.paidFrom
      if (paidOn === null) throw new ToolInputError('paidOn fehlt: Die Rechnung ist noch offen. Frag den Benutzer nach dem Tag der Zahlung.')
      if (paidFrom === null) throw new ToolInputError('paidFrom fehlt: Frag den Benutzer, ob vom Geschäftskonto (business) oder privat (private) bezahlt wurde.')
      await readable(() => repository.setPaid(before.id, paidOn, services.now(), amount ?? before.paidCents, paidFrom))
    }
    const after = (await repository.find(before.id))!
    const payment = (i: IncomingInvoice) => ({ status: i.status, paidOn: i.paidOn, paidFrom: i.paidFrom, paidCents: i.status !== 'paid' ? null : i.paidCents ?? i.grossCents })
    return withEuro({ id: before.id, supplierName: before.supplierName, number: before.number, grossCents: after.grossCents, before: payment(before), after: payment(after), page: `/erp/incoming-invoice?id=${before.id}` })
  },
}

/**
 * Enters a waiting file (from the upload link, the Ablage or the mailbox) as an incoming invoice,
 * like the form "Rechnung erfassen". As in update_incoming_invoice there is no field for the IBAN.
 */
export const recordIncoming: ErpWriteTool = {
  name: 'record_incoming_invoice',
  title: 'Eingangsrechnung erfassen',
  description: 'Erfasst einen wartenden Beleg (list_waiting_files oder waitingFileId aus create_upload_link / drop_file) als Eingangsrechnung oder Gutschrift, wie das Formular „Rechnung erfassen“. '
    + 'Lies vorher den Beleg (get_document mit kind waiting_file) und übernimm nur, was darauf steht; nichts raten. Prüfe mit list_suppliers, ob es den Lieferanten schon gibt (dann supplierId), und mit list_incoming_invoices, ob die Rechnung schon erfasst ist. Zeig dem Benutzer die Werte, bevor du erfasst. '
    + 'Netto und Umsatzsteuer immer laut Beleg, auch wenn weniger gezahlt wurde. Die Rechnung ist danach offen; die Zahlung trägt set_incoming_payment ein. Die IBAN lässt sich nur im Cockpit eintragen. '
    + 'Ist die Datei eine E-Rechnung, zählen Lieferant, Nummer, Datum und Beträge aus der Datei (eInvoice = true).',
  area: 'purchasing',
  writes: true,
  inputSchema: objectSchema({
    fileId: { type: 'integer', minimum: 1, description: 'ID der wartenden Datei.' },
    kind: { type: 'string', enum: ['invoice', 'credit'], description: 'invoice = Rechnung (Standard), credit = Gutschrift/Erstattung (Beträge trotzdem positiv).' },
    relatedId: { type: 'integer', minimum: 1, description: 'Nur bei credit: ID der ursprünglichen Eingangsrechnung, falls erfasst.' },
    supplierId: { type: 'integer', minimum: 1, description: 'Lieferant aus list_suppliers. Entweder supplierId oder supplierName.' },
    supplierName: { type: 'string', maxLength: 100, description: 'Name eines neuen Lieferanten, wie auf dem Beleg (bei Marktplätzen der Verkäufer). Er wird angelegt.' },
    number: { type: 'string', maxLength: 60, description: 'Rechnungsnummer des Lieferanten.' },
    description: { type: 'string', maxLength: DESCRIPTION_LENGTH, description: 'Was gekauft wurde, kurz, z. B. "Kaltgerätekabel deleyCON, 3 m".' },
    issueDate: dateSchema('Rechnungsdatum'),
    dueDate: dateSchema('Optional: fällig am'),
    currency: { type: 'string', enum: Object.keys(CURRENCIES), description: 'Währung der Rechnung, Standard EUR.' },
    net: { type: 'number', minimum: 0, description: 'Netto laut Beleg, in der Währung der Rechnung, z. B. 8.39.' },
    tax: { type: 'number', minimum: 0, description: 'Umsatzsteuer laut Beleg, in der Währung der Rechnung; 0, wenn keine ausgewiesen ist.' },
    euroGross: { type: 'number', exclusiveMinimum: 0, description: 'Nur bei Fremdwährung: abgebuchter Gesamtbetrag in Euro, falls schon bekannt; sonst weglassen.' },
    category: { type: 'string', enum: Object.keys(INCOMING_CATEGORIES), description: `Kategorie: ${Object.entries(INCOMING_CATEGORIES).map(([k, v]) => `${k} = ${v}`).join(', ')}.` },
    note: { type: 'string', maxLength: 500, description: 'Optionale Notiz.' },
    projects: PROJECT_SHARES,
  }, ['fileId', 'number', 'description', 'issueDate', 'net', 'tax', 'category']),
  run: async (args, { services }) => {
    const raw = args.all()
    const files = new MailFileRepository(services.pool)
    const fileId = args.id('fileId')
    // Only what still waits: an ignored or already entered file is not taken by its id.
    const file = (await files.waiting()).some(f => f.id === fileId) ? await files.file(fileId) : null
    if (file === null) throw new ToolInputError('Diese Datei wartet nicht auf das Erfassen. list_waiting_files zeigt, was wartet.')
    const supplierId = args.int('supplierId', { min: 1 })
    const supplierName = args.string('supplierName')?.slice(0, 100) ?? null
    if ((supplierId === null) === (supplierName === null)) throw new ToolInputError('Bitte entweder supplierId oder supplierName angeben.')
    const [net, tax, euroGross] = [centsArg(raw, 'net'), centsArg(raw, 'tax'), centsArg(raw, 'euroGross')]
    if (net === null || tax === null) throw new ToolInputError('net und tax fehlen: Beide stehen auf dem Beleg (tax 0, wenn keine Umsatzsteuer ausgewiesen ist).')
    const currency = args.oneOf('currency', Object.keys(CURRENCIES)) ?? 'EUR'
    if (euroGross !== null && currency === 'EUR') throw new ToolInputError('euroGross gibt es nur bei Rechnungen in Fremdwährung.')
    const kind = args.oneOf('kind', ['invoice', 'credit'] as const) ?? 'invoice'
    const relatedId = args.int('relatedId', { min: 1 })
    if (relatedId !== null && kind !== 'credit') throw new ToolInputError('relatedId gibt es nur bei Gutschriften (kind = credit).')
    for (const key of ['number', 'description', 'note']) {
      if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') throw new ToolInputError(`${key} muss ein Text sein.`)
    }
    if (raw.projects !== undefined && raw.projects !== null && !Array.isArray(raw.projects)) throw new ToolInputError('projects hat die falsche Form.')
    const fields = incomingFromBody({
      number: raw.number, description: raw.description, issueDate: args.date('issueDate'), dueDate: args.date('dueDate'), category: raw.category, note: raw.note,
      net: priceText(net), tax: priceText(tax), euroGross: euroGross === null ? '' : priceText(euroGross), currency, kind, relatedId, iban: null,
      projects: sharesToForm((raw.projects ?? []) as Record<string, unknown>[]),
    }, (await services.master.projects()).map(p => p.id))
    if (typeof fields === 'string') throw new ToolInputError(fields)
    if (fields.description === null) throw new ToolInputError('description fehlt: Was wurde gekauft?')

    const repository = new IncomingRepository(services.pool)
    const suppliersBefore = new Set((await repository.suppliers()).map(s => s.id))
    const { id, warnings, format } = await readable(() => repository.upload({ name: file.name, data: file.content }, { supplierId, supplierName, fields }, fields.category, fields.projects, services.engine, services.now()))
    await files.booked(fileId, id, services.now())
    const invoice = (await repository.find(id))!
    return withEuro({
      created: 'incoming_invoice', id, eInvoice: format !== 'other', newSupplier: !suppliersBefore.has(invoice.supplierId), warnings,
      invoice: incomingOut(invoice, await projectMap(services)), page: `/erp/incoming-invoice?id=${id}`,
      message: 'Erfasst und offen. Eine Zahlung trägt set_incoming_payment ein.',
    })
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
  description: 'Die Firmendaten aus den Einstellungen: Name, Anschrift, Kontakt, Steuernummer, USt-IdNr., Bankverbindung, Kleinunternehmerregelung, Zahlungsziel und die AGB (termsText, Stand termsDate), die mit Angeboten und Aufträgen verschickt werden.',
  area: 'super',
  inputSchema: objectSchema(),
  run: async (_args, { services }) => {
    const s = await services.master.settings()
    if (s === null) return { configured: false }
    return {
      configured: true, name: s.name, ownerName: s.ownerName, contactName: s.contactName, street: s.street, postcode: s.postcode, city: s.city, country: s.country,
      email: s.email, phone: s.phone, website: s.website, taxNumber: s.taxNumber, vatId: s.vatId, iban: s.iban, bic: s.bic, bankName: s.bankName,
      smallBusiness: s.smallBusiness, paymentDays: s.paymentDays, exemptionReason: s.exemptionReason, termsText: s.termsText, termsDate: s.termsDate,
    }
  },
}

export const PURCHASING_TOOLS: ErpWriteTool[] = [listIncoming, getIncoming, describeIncoming, recordIncoming, updateIncoming, setIncomingPayment, listSuppliers, getSupplier, getCosts, getReport, getCompany]
