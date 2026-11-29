import { IncomingRepository } from '../../../lib/erp/incoming'
import { fetchedMailbox, MailFileRepository } from '../../../lib/erp/mailbox'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new IncomingRepository(erp.pool)
  const mailFiles = new MailFileRepository(erp.pool)
  const [invoices, suppliers, projects, waiting, ignoredMailFiles, mailbox] = await Promise.all([repository.list(), repository.suppliers(), erp.master.projects(),
    mailFiles.waiting(), mailFiles.ignored(), fetchedMailbox(erp.pool, erp.crypto, erp.graph)])
  return { invoices, suppliers, projects, mailFiles: waiting, ignoredMailFiles, mailbox, today: erp.today() }
})
