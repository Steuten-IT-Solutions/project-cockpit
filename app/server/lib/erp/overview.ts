import type { Pool } from 'mysql2/promise'
import { canAccess, type Role, SEARCH_KIND_AREA } from '#shared/lib/access'
import { addDays, openAmount, pendingEuros, pendingText } from '#shared/lib/erp'
import { limitByGroup, search, type SearchHit } from '#shared/lib/search'
import { IncomingRepository } from './incoming'
import { InvoiceRepository } from './invoices'
import type { MasterData } from './masterData'
import { SalesRepository } from './sales'
import { SignatureRepository } from './signatures'
import { documentTexts, searchEntries } from './search'
import { SubscriptionRepository } from './subscriptions'
import { TimeRepository } from './timeEntries'

// The ERP's start page and its global search, used by the pages (server/api/erp/overview,
// search) and by the MCP server's tools (server/lib/mcp), so both show the same.

export interface ErpReader {
  pool: Pool
  master: MasterData
  /** Today in the cockpit's time zone. */
  today: () => string
}

/**
 * What needs attention. Each part is filled only for the roles that open it (sales: invoices,
 * subscriptions, time; purchasing: incoming invoices; super: whether the company data is
 * missing). The rest stays empty.
 */
export async function erpOverview(erp: ErpReader, roles: Role[]) {
  const sales = canAccess(roles, 'sales')
  const today = erp.today()
  const [invoices, incoming, subscriptions, time, settings] = await Promise.all([
    sales ? new InvoiceRepository(erp.pool).list(today) : [],
    canAccess(roles, 'purchasing') ? new IncomingRepository(erp.pool).list() : [],
    sales ? new SubscriptionRepository(erp.pool).list() : [],
    sales ? new TimeRepository(erp.pool).list(addDays(today, -1)) : [],
    canAccess(roles, 'super') ? erp.master.settings() : true,
  ])
  const unpaid = invoices.filter(i => i.state === 'open' || i.state === 'overdue')
  const overdue = unpaid.filter(i => i.state === 'overdue')
  const openIncoming = incoming.filter(i => i.status === 'open')
  const openTime = time.filter(t => t.invoiceId === null)
  return {
    hasSettings: settings !== null,
    drafts: invoices.filter(i => i.state === 'draft').length,
    unpaid: { count: unpaid.length, cents: unpaid.reduce((s, i) => s + openAmount(i), 0) },
    overdue: { count: overdue.length, cents: overdue.reduce((s, i) => s + openAmount(i), 0) },
    incoming: { count: openIncoming.length, cents: openIncoming.reduce((s, i) => s + i.grossCents, 0),
      /** Not in cents: invoices in another currency not debited yet, e.g. "20,00 USD"; empty for none. */
      pendingEuro: pendingText(pendingEuros(openIncoming)), dueSoon: openIncoming.filter(i => i.dueDate !== null && i.dueDate <= addDays(today, 7)).length },
    subscriptions: subscriptions.filter(s => s.active).map(s => ({ id: s.id, name: s.name, customerName: s.customerName, nextDate: s.nextDate })).slice(0, 5),
    time: { count: openTime.length, hoursMilli: openTime.filter(t => t.unit === 'HUR').reduce((s, t) => s + t.quantityMilli, 0) },
    overdueList: overdue.slice(0, 10).map(i => ({ id: i.id, number: i.number, customerName: i.customerName, dueDate: i.dueDate, openCents: openAmount(i), reminderLevel: i.reminderLevel })),
    today,
  }
}

/** Records matching a query (customers, invoices, quotes, incoming invoices …), only those the roles open. */
export async function searchRecords(erp: ErpReader, roles: Role[], q: string): Promise<SearchHit[]> {
  if (q.trim() === '') return []
  const incoming = new IncomingRepository(erp.pool)
  const [customers, suppliers, articles, invoices, sales, incomingInvoices, subscriptions, time, projects, texts, signatures] = await Promise.all([
    erp.master.customers(), incoming.suppliers(), erp.master.catalog(), new InvoiceRepository(erp.pool).list(erp.today()),
    new SalesRepository(erp.pool).list(), incoming.list(), new SubscriptionRepository(erp.pool).list(),
    // Like the time page: the last year.
    new TimeRepository(erp.pool).list(addDays(erp.today(), -365)), erp.master.projects(), documentTexts(erp.pool), new SignatureRepository(erp.pool).list(),
  ])
  // Only the records the user's roles open (the pages they lead to would refuse anyway).
  const entries = searchEntries({ customers, suppliers, articles, invoices, sales, signatures, incoming: incomingInvoices, subscriptions, time, projects, ...texts })
    .filter(e => canAccess(roles, SEARCH_KIND_AREA[e.kind] ?? 'super'))
  // Master data (customers, suppliers …) before documents, each group best first.
  return limitByGroup(search(entries, q, Number.MAX_SAFE_INTEGER))
}
