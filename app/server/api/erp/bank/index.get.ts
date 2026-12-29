import { BankRepository } from '../../../lib/erp/bank'
import { suggest } from '../../../lib/erp/bankMatch'
import { IncomingRepository } from '../../../lib/erp/incoming'

// The Kontoauszüge page: stored bookings with suggestions for the open ones, the uploaded
// files, and the incoming invoices a booking can be assigned to.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const bank = new BankRepository(erp.pool)
  const [transactions, files, matchable, hints, all, settings] = await Promise.all([bank.list(), bank.files(), bank.matchableInvoices(), bank.supplierHints(),
    new IncomingRepository(erp.pool).list(), erp.master.settings()])
  const open = transactions.filter(t => t.status === 'open' && t.currency === 'EUR')
  const matches = suggest(open, matchable, hints)
  const matchableIds = new Set(matchable.map(i => i.id))
  return {
    transactions: transactions.map(t => ({ ...t, suggestion: matches.get(t.id)?.suggestion ?? null, candidates: matches.get(t.id)?.candidates ?? [] })),
    files,
    // Short form of every incoming invoice, for names of assigned ones and the manual choice.
    invoices: all.filter(i => i.status !== 'discarded').map(i => ({ id: i.id, supplierName: i.supplierName, number: i.number, kind: i.kind,
      issueDate: i.issueDate, grossCents: i.grossCents, currency: i.currency, originalNetCents: i.originalNetCents, originalTaxCents: i.originalTaxCents, status: i.status, matchable: matchableIds.has(i.id) })),
    businessIban: settings?.iban ?? null,
    today: erp.today(),
  }
})
