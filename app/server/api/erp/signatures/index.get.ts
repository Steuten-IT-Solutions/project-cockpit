import { SignatureRepository } from '../../../lib/erp/signatures'
import { WithdrawalRepository } from '../../../lib/erp/withdrawals'

// Signatures on site, unsigned ones first; ?customer= or ?document= narrows the list. Without
// ?document= also what the form for a new one needs.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const query = getQuery(event)
  const signatures = await new SignatureRepository(erp.pool).list({ customerId: Number(query.customer) || null, documentId: Number(query.document) || null })
  if (query.document !== undefined) return { signatures, withdrawals: [], customers: [], catalog: [], termsDate: null }
  const [withdrawals, customers, catalog, settings] = await Promise.all([new WithdrawalRepository(erp.pool).list(), erp.master.customers(false), erp.master.catalogWithPrices(false), erp.master.settings()])
  return {
    signatures,
    withdrawals,
    customers: customers.map(c => ({ id: c.id, name: c.name, kind: c.kind, email: c.email, categoryId: c.categoryId })),
    catalog,
    termsDate: settings?.termsText ? settings.termsDate : null,
  }
})
