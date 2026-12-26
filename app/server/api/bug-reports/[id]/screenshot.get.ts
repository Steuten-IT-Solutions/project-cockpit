import { TYPES } from '../../../lib/reports/bugReport'
import { BugReportRepository } from '../../../lib/repositories/bugReports'

/** Shown in the browser: the receiver lets only real PNG, JPEG and WebP images through. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = idParam(event)
  const shot = await new BugReportRepository(useCockpit(event).db).screenshot(id)
  if (shot === null) throw createError({ statusCode: 404, statusMessage: 'Kein Bildschirmfoto vorhanden.' })
  return sendFile(event, shot.data, `meldung-${id}.${TYPES[shot.type] ?? 'bin'}`, shot.type, true)
})
