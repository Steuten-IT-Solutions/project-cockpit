import type { Pool } from 'mysql2/promise'
import { CUSTOMER_KINDS, euro, euroPending, INCOMING_CATEGORIES, incomingAmount, INVOICE_STATES, ORDER_STATES, originalGross, quantity, QUOTE_STATES, SUBSCRIPTION_INTERVALS, UNITS } from '#shared/lib/erp'
import { contractName } from '#shared/lib/signatures'
import { amountText, dateText, type SearchEntry } from '#shared/lib/search'
import type { CatalogItem, Choice, Customer, IncomingInvoice, InvoiceSummary, SalesDocument, SignatureSummary, Subscription, Supplier, TimeEntry } from '#shared/types/erp'
import { rows } from './sql'

// The records of the global search. `searchEntries` is pure (unit tested): it turns the lists
// the ERP pages load anyway into entries with the text each record can be found by. The
// data is small (one company), so the server searches it in memory instead of building a
// full-text index in MariaDB.

export interface SearchData {
  customers: Customer[]
  suppliers: Supplier[]
  articles: CatalogItem[]
  invoices: InvoiceSummary[]
  sales: Omit<SalesDocument, 'lines'>[]
  /** Only orders without a quote (kind "job") are found; the rest is found by its customer or document. */
  signatures: SignatureSummary[]
  incoming: IncomingInvoice[]
  subscriptions: Subscription[]
  time: TimeEntry[]
  projects: Choice[]
  /** Notes and position texts per invoice id and per sales document id (not in the lists). */
  invoiceText: Map<number, string>
  salesText: Map<number, string>
}

const join = (...parts: (string | null | undefined)[]): string => parts.filter(p => p !== null && p !== undefined && p !== '').join(' · ')
const words = (...parts: (string | number | null | undefined)[]): string => parts.filter(p => p !== null && p !== undefined && p !== '').join(' ')

export function searchEntries(d: SearchData): SearchEntry[] {
  const project = new Map(d.projects.map(p => [p.id, p.name]))
  const projectName = (id: number | null) => (id === null ? null : project.get(id) ?? null)
  const entries: SearchEntry[] = []

  for (const c of d.customers) {
    entries.push({
      kind: 'customer', title: c.name, to: `/erp/customer?id=${c.id}`,
      detail: join(c.contactName, `${c.postcode} ${c.city}`.trim(), c.archived ? 'archiviert' : null),
      text: words(c.contactName, c.street, c.postcode, c.city, c.country, c.email, c.vatId, c.note, CUSTOMER_KINDS[c.kind], projectName(c.projectId)),
    })
  }
  for (const s of d.suppliers) {
    entries.push({
      kind: 'supplier', title: s.name, to: `/erp/supplier?id=${s.id}`,
      detail: join('Lieferant', s.city),
      text: words(s.vatId, s.taxNumber, s.iban, s.iban?.replace(/\s/g, ''), s.email, s.street, s.postcode, s.city, s.note),
    })
  }
  for (const a of d.articles) {
    entries.push({
      kind: 'article', title: a.name, to: `/erp/article?id=${a.id}`,
      detail: join(`${euro(a.unitPriceCents)} je ${UNITS[a.unit] ?? a.unit}`, a.archived ? 'archiviert' : null),
      text: words(a.description, amountText(a.unitPriceCents)),
    })
  }
  for (const i of d.invoices) {
    const state = INVOICE_STATES[i.state]?.label ?? ''
    const type = i.type === '381' ? (i.correction ? 'Rechnungskorrektur' : 'Stornorechnung') : 'Rechnung'
    entries.push({
      kind: 'invoice', title: i.number ?? (i.type === '381' ? `${type} (Entwurf)` : 'Rechnungsentwurf'), to: `/erp/invoice?id=${i.id}`,
      detail: join(i.customerName, i.issueDate !== null ? dateText(i.issueDate).split(' ')[1] : null, euro(i.grossCents), state),
      text: words(type, i.customerName, state, dateText(i.issueDate), dateText(i.dueDate), amountText(i.grossCents), amountText(i.netCents),
        i.precedingNumber, i.cancelledBy, projectName(i.projectId), d.invoiceText.get(i.id)),
    })
  }
  for (const s of d.sales) {
    const quote = s.kind === 'quote'
    const state = (quote ? QUOTE_STATES : ORDER_STATES)[s.status] ?? ''
    const type = quote ? 'Angebot' : 'Auftragsbestätigung'
    entries.push({
      kind: quote ? 'quote' : 'order', title: s.number ?? `${type} (Entwurf)`, to: `/erp/sales-document?id=${s.id}`,
      detail: join(s.customerName, s.issueDate !== null ? dateText(s.issueDate).split(' ')[1] : null, euro(s.grossCents), state),
      text: words(type, quote ? null : 'auftrag', s.customerName, state, dateText(s.issueDate), amountText(s.grossCents), amountText(s.netCents),
        s.quoteNumber, s.invoiceNumber, projectName(s.projectId), d.salesText.get(s.id)),
    })
  }
  for (const s of d.signatures.filter(s => s.kind === 'job')) {
    const state = s.withdrawnAt !== null ? 'widerrufen' : s.signedAt === null ? 'noch nicht bestätigt' : 'bestätigt'
    entries.push({
      kind: 'job', title: s.number ?? contractName(s), to: `/erp/order?id=${s.id}`,
      detail: join(s.customerName, s.subject?.split('\n')[0], state),
      text: words('auftrag', s.customerName, s.subject, s.price, state),
    })
  }
  for (const i of d.incoming) {
    const type = i.kind === 'credit' ? 'Gutschrift' : 'Eingangsrechnung'
    const state = i.status === 'paid' ? (i.kind === 'credit' ? 'erstattet' : 'bezahlt') : i.status === 'discarded' ? 'verworfen' : 'offen'
    entries.push({
      kind: 'incoming', title: join(i.supplierName, i.description ?? i.number), to: `/erp/incoming-invoice?id=${i.id}`,
      detail: join(type, dateText(i.issueDate).split(' ')[1], incomingAmount(i), state),
      text: words(type, 'beleg', state, i.number, INCOMING_CATEGORIES[i.category], dateText(i.issueDate), dateText(i.dueDate), amountText(i.grossCents),
        amountText(i.netCents), euroPending(i) ? `${amountText(originalGross(i))} euro-betrag fehlt` : null, i.paidCents !== null ? amountText(i.paidCents) : null, i.currency, i.description, i.note, i.fileName, i.iban,
        ...i.projects.map(p => projectName(p.projectId))),
    })
  }
  for (const s of d.subscriptions) {
    entries.push({
      kind: 'subscription', title: s.name, to: `/erp/subscriptions?edit=${s.id}`,
      detail: join(s.customerName, SUBSCRIPTION_INTERVALS[s.intervalMonths], s.active ? `nächste ${dateText(s.nextDate).split(' ')[1]}` : 'pausiert'),
      text: words(s.customerName, s.note, projectName(s.projectId), 'abo wiederkehrend', ...s.lines.map(l => `${l.name} ${l.description ?? ''}`)),
    })
  }
  for (const t of d.time) {
    entries.push({
      kind: 'time', title: t.articleName === null ? t.description : join(t.articleName, t.description.split('\n')[0]), to: `/erp/time?edit=${t.id}`,
      detail: join(dateText(t.workDate).split(' ')[1], t.customerName, `${quantity(t.quantityMilli)} ${UNITS[t.unit] ?? t.unit}`, t.invoiceNumber !== null ? `abgerechnet in ${t.invoiceNumber}` : null),
      text: words(t.customerName, t.articleName, dateText(t.workDate), t.orderNumber, t.invoiceNumber, projectName(t.projectId)),
    })
  }
  for (const p of d.projects) {
    entries.push({ kind: 'project', title: p.name, to: `/project?id=${p.id}`, detail: 'Projekt', text: 'projekt github repository' })
  }
  return entries
}

/** Notes and position texts of invoices and sales documents, which the lists leave out. */
export async function documentTexts(pool: Pool): Promise<{ invoiceText: Map<number, string>, salesText: Map<number, string> }> {
  const [invoiceRows, salesRows] = await Promise.all([
    rows<{ id: number, text: string | null }>(pool, `SELECT i.id, CONCAT_WS(' ', i.note, GROUP_CONCAT(CONCAT_WS(' ', l.name, l.description) SEPARATOR ' ')) AS text
      FROM invoices i LEFT JOIN invoice_lines l ON l.invoice_id = i.id GROUP BY i.id`),
    rows<{ id: number, text: string | null }>(pool, `SELECT s.id, CONCAT_WS(' ', s.note, GROUP_CONCAT(CONCAT_WS(' ', l.name, l.description) SEPARATOR ' ')) AS text
      FROM sales_documents s LEFT JOIN sales_lines l ON l.document_id = s.id GROUP BY s.id`),
  ])
  const toMap = (list: { id: number, text: string | null }[]) => new Map(list.map(r => [r.id, r.text ?? '']))
  return { invoiceText: toMap(invoiceRows), salesText: toMap(salesRows) }
}
