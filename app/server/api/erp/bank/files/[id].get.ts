import { BankRepository } from '../../../../lib/erp/bank'

// A statement file of the business account exactly as uploaded, as a download.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const file = await new BankRepository(useErp(event).pool).file(idParam(event))
  if (file === null) throw createError({ statusCode: 404, statusMessage: 'Die Datei existiert nicht.' })
  return sendFile(event, file.content, file.name, file.type)
})
