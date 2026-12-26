import { BugReportRepository } from '../../../lib/repositories/bugReports'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  await new BugReportRepository(useCockpit(event).db).setDone(idParam(event), null)
  return { message: 'Wieder offen.' }
})
