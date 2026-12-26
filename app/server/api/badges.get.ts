import { canAccess } from '#shared/lib/access'
import { addDays } from '#shared/lib/erp'
import { ciBadge } from '#shared/lib/projects'
import { openTaskCount, type OpenTasks } from '#shared/lib/start'
import { AppOrderRepository } from '../lib/erp/appOrders'
import { IncomingRepository } from '../lib/erp/incoming'
import { InvoiceRepository } from '../lib/erp/invoices'
import { MailFileRepository } from '../lib/erp/mailbox'
import { BugReportRepository } from '../lib/repositories/bugReports'
import { ProjectRepository } from '../lib/repositories/projects'
import { AlertRepository } from '../lib/repositories/status'

// Small counters for the navigation (red dot on the bell, numbers in the sidebar), the start
// page and the number on the app icon. Kept separate from the big dashboard so every page can
// ask for it cheaply; the service worker asks for it too when a push arrives (public/sw.js).
// Each counter only for users whose roles open its area; the others get 0.
// "total" is everything still to do in one number (openTaskCount in shared/lib/start.ts), the
// same things the start page lists under "Braucht Aufmerksamkeit".
export default defineEventHandler(async (event): Promise<OpenTasks & { total: number }> => {
  const roles = await userRoles(event)
  const { db } = useCockpit(event)
  const erp = useErp(event)
  const today = erp.today()
  const sales = canAccess(roles, 'sales')
  const purchasing = canAccess(roles, 'purchasing')
  const superUser = canAccess(roles, 'super')
  const [alerts, invoices, mailFiles, incoming, projects, settings, appOrders, reports] = await Promise.all([
    superUser ? new AlertRepository(db).open() : [],
    sales ? new InvoiceRepository(erp.pool).list(today) : [],
    purchasing ? new MailFileRepository(erp.pool).waiting() : [],
    purchasing ? new IncomingRepository(erp.pool).list() : [],
    superUser ? new ProjectRepository(db).all() : [],
    superUser ? erp.master.settings() : true,
    sales ? new AppOrderRepository(erp.pool).openCount() : 0,
    superUser ? new BugReportRepository(db).openCount() : 0,
  ])
  // Same rule as the start page (api/erp/overview.get.ts): open and due within 7 days, which
  // includes those already past their due date.
  const dueBy = addDays(today, 7)
  const counts: OpenTasks = {
    alerts: alerts.length,
    overdueInvoices: invoices.filter(i => i.state === 'overdue').length,
    mailWaiting: mailFiles.length,
    appOrders,
    bugReports: reports,
    invoiceDrafts: invoices.filter(i => i.state === 'draft').length,
    incomingDueSoon: incoming.filter(i => i.status === 'open' && i.dueDate !== null && i.dueDate <= dueBy).length,
    // Hidden projects are left out, as on the projects page.
    redCi: projects.filter(p => !p.hidden && ciBadge(p.ciStatus, p.ciConclusion)[1] === 'fail').length,
    missingSettings: settings === null,
  }
  return { ...counts, total: openTaskCount(counts) }
})
