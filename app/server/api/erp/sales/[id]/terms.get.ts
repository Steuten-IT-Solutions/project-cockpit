import { SalesRepository, termsFileName } from '../../../../lib/erp/sales'

// The terms (AGB) that are or will be sent with a quote or order.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const terms = await erpAction(() => new SalesRepository(erp.pool).terms(idParam(event), erp.engine, erp.master))
  if (terms === null) throw createError({ statusCode: 404, statusMessage: 'Zu diesem Dokument gibt es keine AGB.' })
  return sendFile(event, terms.content, termsFileName(terms.date), 'application/pdf', true)
})
