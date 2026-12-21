import { periodLabel } from '#shared/lib/vat'
import { ElsterError } from '../../../../lib/erp/elster'
import { EricError } from '../../../../lib/erp/eric'

// Sends a month over ELSTER with the stored certificate and the PIN typed in now (never stored).
// A failed transmission answers 422 with ERiC's messages (it is still listed if it reached ELSTER).
// test = true sends with the test tax number and the test marker: the tax office discards it.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { erp, service } = useElster(event)
  const body = await readObject(event)
  const period = typeof body.period === 'string' ? body.period : ''
  const pin = typeof body.pin === 'string' ? body.pin : ''
  const test = body.test === true
  if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(period)) refuse('Ungültiger Monat.')
  if (pin === '' || pin.length > 255) refuse('Bitte die PIN des Zertifikats eingeben.')
  try {
    const result = await service.send(period, pin, test, user.id, erp.today(), erp.now())
    const what = `${test ? 'Testversand' : result.corrected ? 'Berichtigte Voranmeldung' : 'Voranmeldung'} ${periodLabel(period)}`
    if (!result.ok) refuse(`${what} nicht übermittelt: ${result.errors.join(' ')}`)
    const problems = result.errors.length > 0 ? ` ${result.errors.join(' ')}` : ''
    return { ...result, message: `${what} übermittelt (Transferticket ${result.ticket}).${problems}` }
  }
  catch (e) {
    if (e instanceof ElsterError || e instanceof EricError) refuse(e.message)
    throw e
  }
})
