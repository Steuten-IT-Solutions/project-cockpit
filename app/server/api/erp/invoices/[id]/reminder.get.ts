import { addressee } from '#shared/lib/personName'
import { nextReminder } from '../../../../lib/erp/dunning'
import { InvoiceRepository } from '../../../../lib/erp/invoices'

// The next reminder as it would be sent, for the confirmation on the page.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const invoice = await new InvoiceRepository(erp.pool).find(idParam(event), erp.today())
  if (invoice === null) throw createError({ statusCode: 404, statusMessage: 'Die Rechnung existiert nicht.' })
  return erpAction(async () => {
    const [settings, customer] = await Promise.all([erp.master.settings(), erp.master.customer(invoice.customerId)])
    // The page shows the plain text; the HTML version with its image is only needed for sending.
    const { html: _html, ...reminder } = nextReminder(invoice, settings, erp.today(), customer === null ? null : addressee(customer))
    return { ...reminder, to: invoice.customerEmail }
  })
})
