import { BankRepository } from '../../../lib/erp/bank'
import { InvoiceRepository } from '../../../lib/erp/invoices'
import { IncomingRepository } from '../../../lib/erp/incoming'

// The Kontoauszüge page: stored bookings with suggestions for the open ones, the uploaded
// files, and the invoices (incoming and outgoing) a booking can be assigned to.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const bank = new BankRepository(erp.pool)
  const [{ transactions, incoming, outgoing }, files, all, issued, settings] = await Promise.all([bank.withSuggestions(), bank.files(),
    new IncomingRepository(erp.pool).list(), new InvoiceRepository(erp.pool).list(erp.today()), erp.master.settings()])
  const matchableIds = new Set(incoming.map(i => i.id))
  const open = new Map(outgoing.map(i => [i.id, i.openCents]))
  return {
    transactions,
    files,
    // Short form of every incoming invoice, for names of assigned ones and the manual choice.
    invoices: all.filter(i => i.status !== 'discarded').map(i => ({ id: i.id, supplierName: i.supplierName, number: i.number, kind: i.kind,
      issueDate: i.issueDate, grossCents: i.grossCents, currency: i.currency, originalNetCents: i.originalNetCents, originalTaxCents: i.originalTaxCents, status: i.status, matchable: matchableIds.has(i.id) })),
    // The same for the invoices issued to customers.
    outgoing: issued.filter(i => i.type === '380' && i.status === 'final').map(i => ({ id: i.id, customerName: i.customerName, number: i.number, issueDate: i.issueDate,
      grossCents: i.grossCents, openCents: open.get(i.id) ?? 0, matchable: open.has(i.id) })),
    businessIban: settings?.iban ?? null,
    today: erp.today(),
  }
})
