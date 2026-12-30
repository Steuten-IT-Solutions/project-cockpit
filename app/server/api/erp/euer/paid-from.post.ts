import { EuerRepository } from '../../../lib/erp/euer'

// Fills in "Bezahlt von" for several paid invoices at once: { ids: [1, 2], paidFrom: 'private' }.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const ids = Array.isArray(body.ids) ? body.ids : []
  if (ids.length === 0 || ids.length > 1000 || !ids.every(id => Number.isInteger(id) && id > 0)) refuse('Bitte mindestens eine Rechnung auswählen.')
  if (body.paidFrom !== 'business' && body.paidFrom !== 'private') refuse('Bitte angeben, von welchem Konto bezahlt wurde.')
  const count = await new EuerRepository(erp.pool).setPaidFrom(ids as number[], body.paidFrom)
  return { message: count === 1 ? 'Bei einer Rechnung eingetragen.' : `Bei ${count} Rechnungen eingetragen.` }
})
