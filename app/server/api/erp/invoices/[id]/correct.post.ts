import { InvoiceRepository } from '../../../../lib/erp/invoices'

// A draft of a Rechnungskorrektur with the invoice's positions, to be cut down to what is credited.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  return { id: await erpAction(() => new InvoiceRepository(erp.pool).draftCredit(idParam(event), true, null, null, erp.now())) }
})
