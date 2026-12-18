import { VatRepository } from '../../../../../lib/erp/vat'

// Removes a payment that was recorded by mistake.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  if (!await new VatRepository(erp.pool).deletePayment(idParam(event))) refuse('Diese Zahlung gibt es nicht mehr.')
  return { message: 'Zahlung entfernt.' }
})
