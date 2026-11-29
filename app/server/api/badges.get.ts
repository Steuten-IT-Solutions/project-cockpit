import { InvoiceRepository } from '../lib/erp/invoices'
import { MailFileRepository } from '../lib/erp/mailbox'
import { AlertRepository } from '../lib/repositories/status'

// Small counters for the navigation (red dot on the bell, numbers in the sidebar) and the start
// page. Kept separate from the big dashboard so every page can ask for it cheaply.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { db } = useCockpit(event)
  const erp = useErp(event)
  const [alerts, invoices, mailFiles] = await Promise.all([
    new AlertRepository(db).open(),
    new InvoiceRepository(erp.pool).list(erp.today()),
    new MailFileRepository(erp.pool).waiting(),
  ])
  return {
    alerts: alerts.length,
    overdueInvoices: invoices.filter(i => i.state === 'overdue').length,
    mailWaiting: mailFiles.length,
  }
})
