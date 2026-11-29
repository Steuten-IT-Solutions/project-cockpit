import { canAccess } from '#shared/lib/access'
import { InvoiceRepository } from '../lib/erp/invoices'
import { MailFileRepository } from '../lib/erp/mailbox'
import { AlertRepository } from '../lib/repositories/status'

// Small counters for the navigation (red dot on the bell, numbers in the sidebar) and the start
// page. Kept separate from the big dashboard so every page can ask for it cheaply.
// Each counter only for users whose roles open its area; the others get 0.
export default defineEventHandler(async (event) => {
  const roles = await userRoles(event)
  const { db } = useCockpit(event)
  const erp = useErp(event)
  const [alerts, invoices, mailFiles] = await Promise.all([
    canAccess(roles, 'super') ? new AlertRepository(db).open() : [],
    canAccess(roles, 'sales') ? new InvoiceRepository(erp.pool).list(erp.today()) : [],
    canAccess(roles, 'purchasing') ? new MailFileRepository(erp.pool).waiting() : [],
  ])
  return {
    alerts: alerts.length,
    overdueInvoices: invoices.filter(i => i.state === 'overdue').length,
    mailWaiting: mailFiles.length,
  }
})
