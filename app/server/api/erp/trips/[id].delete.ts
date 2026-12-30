import { TripRepository } from '../../../lib/erp/trips'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  if (!await new TripRepository(useErp(event).pool).remove(idParam(event))) refuse('Diese Fahrt gibt es nicht mehr.')
  return { message: 'Fahrt gelöscht.' }
})
