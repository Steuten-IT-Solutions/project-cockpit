import { VatRepository } from '../../../../../lib/erp/vat'

// The transfer confirmation of a payment, exactly as uploaded; opens in the browser.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const receipt = await new VatRepository(useErp(event).pool).receipt(idParam(event))
  if (receipt === null) throw createError({ statusCode: 404, statusMessage: 'Zu dieser Zahlung gibt es keine Bestätigung.' })
  return sendFile(event, receipt.content, receipt.name, receipt.type, true)
})
