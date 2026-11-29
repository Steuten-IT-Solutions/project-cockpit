import { groupBy, supplierFigures } from '#shared/lib/masterData'
import { IncomingRepository } from '../../../lib/erp/incoming'

// The suppliers list: every supplier with the figures of its incoming invoices.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new IncomingRepository(erp.pool)
  const [suppliers, invoices] = await Promise.all([repository.suppliers(), repository.list()])
  const today = erp.today()
  const bySupplier = groupBy(invoices, i => i.supplierId)
  return { suppliers: suppliers.map(s => ({ ...s, figures: supplierFigures(bySupplier.get(s.id) ?? [], today) })), today }
})
