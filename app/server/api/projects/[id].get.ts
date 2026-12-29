import type { ProjectPage } from '#shared/types/cockpit'
import { addMonths, pendingText } from '#shared/lib/erp'
import { expenseCents, pendingRows, projectMonthlyCents, recurringCosts, splitSigned } from '#shared/lib/expenses'
import { expenseRows } from '../../lib/erp/expenses'
import { NoteRepository, ProjectRepository } from '../../lib/repositories/projects'
import { AlertRepository, alertsByInstallation, InstallationRepository, reportsByRepository, StatusRepository } from '../../lib/repositories/status'
import { VercelRepository, vercelByRepository } from '../../lib/repositories/vercel'

// One project with its note (GET /project?id= of the PHP cockpit).
export default defineEventHandler(async (event): Promise<ProjectPage> => {
  await requireUser(event)
  const { db } = useCockpit(event)
  const project = await new ProjectRepository(db).find(idParam(event))
  if (project === null) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  const ref = [{ id: project.id, fullName: project.fullName }]
  const erp = useErp(event)
  const today = erp.today()
  const recurringFrom = addMonths(today, -26)
  const [vercel, reports, installations, openAlerts, expenses, settings, history] = await Promise.all([
    new VercelRepository(db).all(),
    new StatusRepository(db).all(),
    new InstallationRepository(db).all(),
    new AlertRepository(db).open(),
    expenseRows(erp.pool, recurringFrom, project.id),
    erp.master.settings(),
    new NoteRepository(db).history(project.id, 20),
  ])
  // The project's costs from its share of the incoming invoices (see /api/costs).
  const smallBusiness = settings?.smallBusiness ?? true
  const year = today.slice(0, 4)
  const share = (row: typeof expenses[number]) => {
    const parts = splitSigned(expenseCents(row, smallBusiness), row.projects.map(p => p.shareBp))
    return parts[row.projects.findIndex(p => p.projectId === project.id)] ?? 0
  }
  const recurring = recurringCosts(expenses, smallBusiness, today)
    .map(c => ({ supplierName: c.supplierName, intervalMonths: c.intervalMonths, monthlyCents: projectMonthlyCents(c, project.id), missing: c.missing }))
    .filter(c => c.monthlyCents !== 0)
  const own = installations.filter(i => i.kompanie.toLowerCase() === project.fullName.toLowerCase())
  // Format 1 rows of a variant that already sends format 2 are outdated.
  const variants = new Set(own.map(i => i.variant))
  return {
    now: Math.floor(Date.now() / 1000),
    project,
    vercel: vercelByRepository(vercel, ref)[project.id] ?? [],
    reports: (reportsByRepository(reports, ref)[project.id] ?? []).filter(r => !variants.has(r.variant)),
    installations: own,
    alertsByInstallation: alertsByInstallation(openAlerts),
    costs: {
      year: Number(year),
      yearCents: expenses.filter(r => r.issueDate.startsWith(`${year}-`)).reduce((sum, r) => sum + share(r), 0),
      // Invoices of the year without a euro amount yet are not in yearCents; whole amounts, not the share.
      pendingEuro: pendingText(pendingRows(expenses.filter(r => r.issueDate.startsWith(`${year}-`)))),
      recurring,
    },
    history,
  }
})
