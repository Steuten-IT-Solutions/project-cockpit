import { BankRepository } from '../erp/bank'
import { InvoiceRepository } from '../erp/invoices'
import { IncomingRepository } from '../erp/incoming'
import type { ErpWriter } from './drafts'
import { page, PAGING, withEuro } from './shape'
import { objectSchema, type ToolDef } from './tools'

// The bookings of the bank statements (page "Kontoauszüge") for Claude, role Super like the page.
// Reading only: assigning marks invoices as paid, and payments are made in the browser.

const STATUS = ['open', 'matched', 'ignored', 'all'] as const

const listBankTransactions: ToolDef<ErpWriter> = {
  name: 'list_bank_transactions',
  title: 'Buchungen der Kontoauszüge auflisten',
  description: 'Buchungen aus den eingelesenen Kontoauszügen, neueste zuerst (amountCents negativ = Abbuchung, positiv = Geldeingang). '
    + 'status: open = noch ohne Rechnung (Standard), matched = zugeordnet (incomingInvoice oder invoice), ignored = beiseitegelegt mit ignoredReason. '
    + 'Offene Buchungen haben, wenn eine Rechnung sicher passt, suggestion mit den Gründen. Zuordnen geht nur im Cockpit.',
  area: 'super',
  inputSchema: objectSchema({
    status: { type: 'string', enum: STATUS, description: 'Standard: open.' },
    direction: { type: 'string', enum: ['in', 'out'], description: 'in = Geldeingänge, out = Abbuchungen; ohne Angabe beide.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const status = args.oneOf('status', STATUS) ?? 'open'
    const direction = args.oneOf('direction', ['in', 'out'] as const)
    const [{ transactions }, incoming, issued] = await Promise.all([new BankRepository(services.pool).withSuggestions(),
      new IncomingRepository(services.pool).list(), new InvoiceRepository(services.pool).list(services.today())])
    const incomingInvoice = (id: number | null) => {
      const i = incoming.find(v => v.id === id)
      return i === undefined ? null : { id: i.id, supplierName: i.supplierName, number: i.number, grossCents: i.grossCents }
    }
    const invoice = (id: number | null) => {
      const i = issued.find(v => v.id === id)
      return i === undefined ? null : { id: i.id, customerName: i.customerName, number: i.number, grossCents: i.grossCents }
    }
    const found = transactions.filter(t => (status === 'all' || t.status === status) && (direction === null || (t.amountCents > 0) === (direction === 'in')))
    return withEuro({
      page: '/erp/bank',
      ...page(found.map(t => ({
        id: t.id, bookingDate: t.bookingDate, amountCents: t.amountCents, currency: t.currency, accountKind: t.accountKind, counterpartyName: t.counterpartyName,
        purpose: t.purpose, bookingText: t.bookingText, status: t.status, ignoredReason: t.ignoredReason,
        incomingInvoice: incomingInvoice(t.incomingInvoiceId), invoice: invoice(t.invoiceId),
        suggestion: t.suggestion !== null
          ? { incomingInvoice: incomingInvoice(t.suggestion.invoiceId), reasons: t.suggestion.reasons }
          : t.incomeSuggestion !== null
            ? { invoice: invoice(t.incomeSuggestion.invoiceId), skontoCents: t.incomeSuggestion.skontoCents, reasons: t.incomeSuggestion.reasons }
            : null,
      })), args),
    })
  },
}

export const BANK_TOOLS: ToolDef<ErpWriter>[] = [listBankTransactions]
