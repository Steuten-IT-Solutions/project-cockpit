import { supplierFigures } from '#shared/lib/masterData'
import { IncomingRepository } from '../../../lib/erp/incoming'

// One supplier with its incoming invoices, newest first (the order of the list).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new IncomingRepository(erp.pool)
  const supplier = await repository.supplier(idParam(event))
  if (supplier === null) throw createError({ statusCode: 404, statusMessage: 'Den Lieferanten gibt es nicht.' })
  const invoices = (await repository.list()).filter(i => i.supplierId === supplier.id)
  const today = erp.today()
  return { supplier, invoices, figures: supplierFigures(invoices, today), today }
})
