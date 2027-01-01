import { customerFigures } from '#shared/lib/masterData'
import { InvoiceRepository } from '../../../lib/erp/invoices'
import { SalesRepository } from '../../../lib/erp/sales'
import { SignatureRepository } from '../../../lib/erp/signatures'
import { SubscriptionRepository } from '../../../lib/erp/subscriptions'
import { needsVatIdCheck, VatIdCheckRepository } from '../../../lib/erp/vatIdCheck'

// One customer with everything that refers to it: invoices, quotes, orders, recurring
// invoices. The lists are small (one company), so they are filtered here.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const customer = await erp.master.customer(idParam(event))
  if (customer === null) throw createError({ statusCode: 404, statusMessage: 'Den Kunden gibt es nicht.' })
  const today = erp.today()
  const [invoices, documents, subscriptions, projects, paymentTerms, categories, vatChecks, signatures] = await Promise.all([
    new InvoiceRepository(erp.pool).list(today),
    new SalesRepository(erp.pool).list(),
    new SubscriptionRepository(erp.pool).list(),
    erp.master.projects(),
    erp.master.paymentTerms(),
    erp.master.categories(),
    new VatIdCheckRepository(erp.pool).forCustomer(customer.id),
    new SignatureRepository(erp.pool).list({ customerId: customer.id }),
  ])
  const mine = invoices.filter(i => i.customerId === customer.id)
  return {
    customer,
    projects,
    paymentTerms,
    categories,
    invoices: mine,
    documents: documents.filter(d => d.customerId === customer.id),
    // Without a quote; signed quotes are shown on the quote itself.
    orders: signatures.filter(s => s.kind === 'job'),
    subscriptions: subscriptions.filter(s => s.customerId === customer.id),
    figures: customerFigures(mine),
    // The BZSt checks of the customer's EU VAT id, newest first; vatCheckable: whether its id can be checked.
    vatChecks,
    vatCheckable: needsVatIdCheck(customer),
    today,
  }
})
