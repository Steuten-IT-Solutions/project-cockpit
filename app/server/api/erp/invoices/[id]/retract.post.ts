import { cleanText } from '#shared/lib/erp'
import { InvoiceRepository } from '../../../../lib/erp/invoices'

// Takes back a cancellation or correction that the customer never got.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const reason = cleanText((await readObject(event)).reason, 300)
  const number = await erpAction(() => new InvoiceRepository(erp.pool).retract(idParam(event), reason, erp.now()))
  return { message: `${number} zurückgezogen.` }
})
