import { SalesRepository, WITHDRAWAL_FILE_NAME } from '../../../../lib/erp/sales'

// The withdrawal notice (Widerrufsbelehrung) sent with a quote or order to a private customer.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const content = await new SalesRepository(useErp(event).pool).storedWithdrawal(idParam(event))
  if (content === null) throw createError({ statusCode: 404, statusMessage: 'Zu diesem Dokument gibt es keine Widerrufsbelehrung.' })
  return sendFile(event, content, WITHDRAWAL_FILE_NAME, 'application/pdf', true)
})
