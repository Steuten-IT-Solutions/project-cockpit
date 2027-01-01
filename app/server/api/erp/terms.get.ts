import { currentTerms, termsFileName } from '../../lib/erp/sales'

// The terms (AGB) of the settings as the PDF customers get.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const terms = await erpAction(() => currentTerms(erp.engine, erp.master))
  if (terms === null) throw createError({ statusCode: 404, statusMessage: 'Es sind noch keine AGB hinterlegt.' })
  return sendFile(event, terms.content, termsFileName(terms.date), 'application/pdf', true)
})
