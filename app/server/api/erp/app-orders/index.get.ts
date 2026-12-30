import { proposeArticles, proposeCustomer } from '#shared/lib/appOrders'
import { AppOrderRepository } from '../../../lib/erp/appOrders'

/** The orders with what the page proposes for accepting an open one. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const [orders, customers, catalog] = await Promise.all([new AppOrderRepository(erp.pool).list(), erp.master.customers(false), erp.master.catalog(false)])
  return {
    orders: orders.map(o => ({ ...o, proposal: o.status === 'open' ? { customerId: proposeCustomer(customers, o), ...proposeArticles(catalog, o.maintenanceMonths, o.offer) } : null })),
    customers: customers.map(c => ({ id: c.id, name: c.name })),
    articles: catalog.map(a => ({ id: a.id, name: a.name, intervalMonths: a.intervalMonths })),
  }
})
