import { KEEP_DONE_DAYS } from '#shared/lib/bugReports'
import { BugReportRepository } from '../../../lib/repositories/bugReports'
import { utc } from '../../../lib/time'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  await new BugReportRepository(useCockpit(event).db).setDone(idParam(event), utc())
  return { message: `Erledigt. Die Meldung wird in ${KEEP_DONE_DAYS} Tagen gelöscht.` }
})
