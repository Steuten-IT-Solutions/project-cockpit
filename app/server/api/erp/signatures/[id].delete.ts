import { SignatureRepository } from '../../../lib/erp/signatures'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  if (!await new SignatureRepository(useErp(event).pool).remove(idParam(event))) refuse('Unterschriebenes kann nicht gelöscht werden.')
  return { message: 'Verworfen.' }
})
