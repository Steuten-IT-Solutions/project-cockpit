import { ANNUAL_KINDS, ANNUAL_YEARS, isAnnualKind } from '#shared/lib/annual'
import { ElsterError } from '../../../lib/erp/elster'
import { EricError } from '../../../lib/erp/eric'

// Sends a yearly return over ELSTER with the stored certificate and the PIN typed in now (never
// stored): { kind, year, pin, test }. test = true uses the test tax number and the test marker,
// so no tax office processes it.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { erp, service } = useAnnual(event)
  const body = await readObject(event)
  const { kind, year } = body
  const pin = typeof body.pin === 'string' ? body.pin : ''
  // Anything but an explicit false is a test: filing for real must be meant.
  const test = body.test !== false
  if (!isAnnualKind(kind) || typeof year !== 'number' || !ANNUAL_YEARS.includes(year)) refuse('Dieses Formular kann das ERP nicht schreiben.')
  if (pin === '' || pin.length > 255) refuse('Bitte die PIN des Zertifikats eingeben.')
  try {
    const result = await service.send(kind, year, pin, test, user.id, erp.today(), erp.now())
    const what = `${test ? 'Testversand ' : result.corrected ? 'Berichtigte ' : ''}${ANNUAL_KINDS[kind]} ${year}`
    if (!result.ok) refuse(`${what} nicht übermittelt: ${result.errors.join(' ')}`)
    return { ...result, message: `${what} übermittelt (Transferticket ${result.ticket}).` }
  }
  catch (e) {
    if (e instanceof ElsterError || e instanceof EricError) refuse(e.message)
    throw e
  }
})
