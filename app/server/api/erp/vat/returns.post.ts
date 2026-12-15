import { periodLabel } from '#shared/lib/vat'
import { VatError, VatRepository } from '../../../lib/erp/vat'

// Records that the return of a month was filed by hand in Mein ELSTER, with today's values.
// A second record for the same month is a corrected return (Kz 10).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const period = typeof body.period === 'string' ? body.period : ''
  const filedOn = typeof body.filedOn === 'string' ? body.filedOn : ''
  const note = typeof body.note === 'string' && body.note.trim() !== '' ? body.note.trim().slice(0, 255) : null
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) refuse('Ungültiger Monat.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filedOn) || Number.isNaN(Date.parse(filedOn)) || filedOn > erp.today()) refuse('Bitte das Datum der Abgabe angeben (nicht in der Zukunft).')
  if (filedOn < `${period}-01`) refuse('Die Abgabe kann nicht vor dem Monat selbst liegen.')
  try {
    const record = await new VatRepository(erp.pool).recordFiled(period, filedOn, 'manual', null, note, user.id, erp.now())
    return { message: `${record.corrected ? 'Berichtigte Voranmeldung' : 'Voranmeldung'} ${periodLabel(period)} als abgegeben vermerkt.` }
  }
  catch (e) {
    if (e instanceof VatError) refuse(e.message)
    throw e
  }
})
