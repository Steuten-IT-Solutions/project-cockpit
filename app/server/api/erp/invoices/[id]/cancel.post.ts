import { InvoiceRepository } from '../../../../lib/erp/invoices'

// A draft of a Stornorechnung over the whole invoice; finalizing it cancels the invoice.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  return { id: await erpAction(() => new InvoiceRepository(erp.pool).draftCredit(idParam(event), false, null, null, erp.now())) }
})
