import { BankRepository } from '../../../../lib/erp/bank'

// Assigns a booking to the incoming invoice it paid; the invoice becomes paid on the booking day.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const invoiceId = (await readObject(event)).invoiceId
  if (typeof invoiceId !== 'number' || !Number.isSafeInteger(invoiceId) || invoiceId <= 0) refuse('Bitte eine Eingangsrechnung wählen.')
  await erpAction(() => new BankRepository(erp.pool).match(idParam(event), invoiceId, erp.now()))
  return { message: 'Zugeordnet. Die Rechnung ist als bezahlt markiert.' }
})
