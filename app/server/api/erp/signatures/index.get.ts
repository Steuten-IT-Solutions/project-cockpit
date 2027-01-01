import { SignatureRepository } from '../../../lib/erp/signatures'

// Signatures on site, unsigned ones first; ?customer= or ?document= narrows the list. Without
// ?document= also what the form for a new one needs.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const query = getQuery(event)
  const signatures = await new SignatureRepository(erp.pool).list({ customerId: Number(query.customer) || null, documentId: Number(query.document) || null })
  if (query.document !== undefined) return { signatures, customers: [], catalog: [], termsDate: null }
  const [customers, catalog, settings] = await Promise.all([erp.master.customers(false), erp.master.catalogWithPrices(false), erp.master.settings()])
  return {
    signatures,
    customers: customers.map(c => ({ id: c.id, name: c.name, kind: c.kind, categoryId: c.categoryId })),
    catalog,
    termsDate: settings?.termsText ? settings.termsDate : null,
  }
})
