import { customerFigures, groupBy } from '#shared/lib/masterData'
import { InvoiceRepository } from '../../../lib/erp/invoices'

// The customers list with the figures of each customer's invoices; projects for the form.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const [customers, projects, invoices, paymentTerms, categories] = await Promise.all([
    erp.master.customers(), erp.master.projects(), new InvoiceRepository(erp.pool).list(erp.today()), erp.master.paymentTerms(), erp.master.categories(),
  ])
  const byCustomer = groupBy(invoices, i => i.customerId)
  return { customers: customers.map(c => ({ ...c, figures: customerFigures(byCustomer.get(c.id) ?? []) })), projects, paymentTerms, categories }
})
