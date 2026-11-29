import { canAccess, SEARCH_KIND_AREA } from '#shared/lib/access'
import { addDays } from '#shared/lib/erp'
import { limitByGroup, search } from '#shared/lib/search'
import { IncomingRepository } from '../../lib/erp/incoming'
import { InvoiceRepository } from '../../lib/erp/invoices'
import { SalesRepository } from '../../lib/erp/sales'
import { documentTexts, searchEntries } from '../../lib/erp/search'
import { SubscriptionRepository } from '../../lib/erp/subscriptions'
import { TimeRepository } from '../../lib/erp/timeEntries'

// GET /api/erp/search?q=… – the records of the global search (customers, invoices, quotes,
// incoming invoices and so on). Pages and settings are searched in the browser.
export default defineEventHandler(async (event) => {
  const roles = await userRoles(event)
  const q = String(getQuery(event).q ?? '').slice(0, 200)
  if (q.trim() === '') return { hits: [] }
  const erp = useErp(event)
  const incoming = new IncomingRepository(erp.pool)
  const [customers, suppliers, articles, invoices, sales, incomingInvoices, subscriptions, time, projects, texts] = await Promise.all([
    erp.master.customers(), incoming.suppliers(), erp.master.catalog(), new InvoiceRepository(erp.pool).list(erp.today()),
    new SalesRepository(erp.pool).list(), incoming.list(), new SubscriptionRepository(erp.pool).list(),
    // Like the time page: the last year.
    new TimeRepository(erp.pool).list(addDays(erp.today(), -365)), erp.master.projects(), documentTexts(erp.pool),
  ])
  // Only the records the user's roles open (the pages they lead to would refuse anyway).
  const entries = searchEntries({ customers, suppliers, articles, invoices, sales, incoming: incomingInvoices, subscriptions, time, projects, ...texts })
    .filter(e => canAccess(roles, SEARCH_KIND_AREA[e.kind] ?? 'super'))
  // Master data (customers, suppliers …) before documents, each group best first.
  return { hits: limitByGroup(search(entries, q, Number.MAX_SAFE_INTEGER)) }
})
