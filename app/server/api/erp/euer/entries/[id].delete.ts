import { EuerRepository } from '../../../../lib/erp/euer'

// Removes an amount that was added by hand.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  if (!await new EuerRepository(useErp(event).pool).removeEntry(idParam(event))) refuse('Diesen Eintrag gibt es nicht mehr.')
  return { message: 'Entfernt.' }
})
