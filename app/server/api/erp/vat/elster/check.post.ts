import { ElsterError } from '../../../../lib/erp/elster'
import { EricError } from '../../../../lib/erp/eric'

// Checks a month with ERiC like the tax office would, without sending. Answers ERiC's errors and
// hints and the preview of the return as PDF (base64).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, service } = useElster(event)
  const body = await readObject(event)
  const period = typeof body.period === 'string' ? body.period : ''
  if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(period)) refuse('Ungültiger Monat.')
  try {
    return await service.check(period, body.test === true, erp.today())
  }
  catch (e) {
    if (e instanceof ElsterError || e instanceof EricError) refuse(e.message)
    throw e
  }
})
