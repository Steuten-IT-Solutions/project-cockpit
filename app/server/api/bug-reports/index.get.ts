import { BugReportRepository } from '../../lib/repositories/bugReports'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  return { reports: await new BugReportRepository(useCockpit(event).db).list() }
})
