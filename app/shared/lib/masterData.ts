import type { IncomingInvoice, InvoiceSummary } from '../types/erp'
import { openAmount, pendingEuros, pendingText } from './erp'

// Key figures of a customer or supplier for its list row and its detail page. Pure, so they
// are unit tested; the server computes them from the lists it loads anyway.

export interface PartnerFigures {
  /** Invoices that count: issued (no drafts, no cancellations) or, for suppliers, not discarded. */
  invoices: number
  /** Still to be paid: by the customer to us, or by us to the supplier. */
  openCents: number
  /** The part of openCents whose due date has passed. */
  overdueCents: number
  /** Suppliers only: open invoices in another currency whose euros are unknown, not in openCents, e.g. "20,00 USD". */
  pendingEuro?: string
  /** Date of the newest invoice, null if none. */
  lastDate: string | null
}

const NONE: PartnerFigures = { invoices: 0, openCents: 0, overdueCents: 0, lastDate: null }

/** Figures of one customer from its invoices (InvoiceSummary.state already knows "overdue"). */
export function customerFigures(invoices: InvoiceSummary[]): PartnerFigures {
  const f = { ...NONE }
  for (const i of invoices) {
    // Drafts are not invoices yet; a cancellation (381) only takes back another one.
    if (i.state === 'draft' || i.type === '381') continue
    f.invoices++
    if (i.issueDate !== null && (f.lastDate === null || i.issueDate > f.lastDate)) f.lastDate = i.issueDate
    if (i.state === 'open' || i.state === 'overdue') {
      const open = openAmount(i)
      f.openCents += open
      if (i.state === 'overdue') f.overdueCents += open
    }
  }
  return f
}

/** Figures of one supplier from its incoming invoices; credit notes do not count as invoices. */
export function supplierFigures(invoices: IncomingInvoice[], today: string): PartnerFigures {
  const f = { ...NONE }
  for (const i of invoices) {
    if (i.status === 'discarded' || i.kind === 'credit') continue
    f.invoices++
    if (f.lastDate === null || i.issueDate > f.lastDate) f.lastDate = i.issueDate
    if (i.status === 'open') {
      f.openCents += i.grossCents
      if (i.dueDate !== null && i.dueDate < today) f.overdueCents += i.grossCents
    }
  }
  const pending = pendingText(pendingEuros(invoices.filter(i => i.status === 'open' && i.kind === 'invoice')))
  return pending === '' ? f : { ...f, pendingEuro: pending }
}

/** Groups records by an id, e.g. invoices by customerId; ids without records are missing. */
export function groupBy<T>(list: T[], key: (item: T) => number): Map<number, T[]> {
  const map = new Map<number, T[]>()
  for (const item of list) {
    const k = key(item)
    const group = map.get(k)
    if (group === undefined) map.set(k, [item])
    else group.push(item)
  }
  return map
}
