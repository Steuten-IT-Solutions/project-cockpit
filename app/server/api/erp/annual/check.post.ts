import { ANNUAL_YEARS, isAnnualKind } from '#shared/lib/annual'
import { ElsterError } from '../../../lib/erp/elster'
import { EricError } from '../../../lib/erp/eric'

// Checks a yearly return with ERiC like the tax office would, without sending:
// { kind: 'vat' | 'euer', year, test }. Answers errors, hints and a preview PDF (base64).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, service } = useAnnual(event)
  const { kind, year, test } = await readObject(event)
  if (!isAnnualKind(kind) || typeof year !== 'number' || !ANNUAL_YEARS.includes(year)) refuse('Dieses Formular kann das ERP nicht schreiben.')
  try {
    return await service.check(kind, year, test === true, erp.today())
  }
  catch (e) {
    if (e instanceof ElsterError || e instanceof EricError) refuse(e.message)
    throw e
  }
})
