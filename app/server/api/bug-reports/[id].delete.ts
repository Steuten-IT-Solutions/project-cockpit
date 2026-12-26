import { BugReportRepository } from '../../lib/repositories/bugReports'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  await new BugReportRepository(useCockpit(event).db).delete(idParam(event))
  return { message: 'Fehlermeldung gelöscht.' }
})
