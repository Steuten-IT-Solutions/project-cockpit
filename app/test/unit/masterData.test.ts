import { describe, expect, it } from 'vitest'
import { customerFigures, groupBy, supplierFigures } from '../../shared/lib/masterData'
import type { IncomingInvoice, InvoiceSummary } from '../../shared/types/erp'

function invoice(p: Partial<InvoiceSummary>): InvoiceSummary {
  return {
    id: 1, type: '380', status: 'final', number: 'R1', customerId: 1, customerName: 'K', projectId: null, issueDate: '2026-01-01', deliveryDate: '2026-01-01',
    dueDate: '2026-01-15', netCents: 1000, taxCents: 0, grossCents: 1000, paidCents: 0, creditedCents: 0, correction: false, state: 'open', reminderLevel: 0,
    sentAt: null, precedingNumber: null, cancelledBy: null, language: 'de', ...p,
  }
}

function incoming(p: Partial<IncomingInvoice>): IncomingInvoice {
  return {
    id: 1, supplierId: 1, supplierName: 'L', status: 'open', kind: 'invoice', relatedId: null, number: 'E1', issueDate: '2026-01-01', dueDate: null,
    netCents: 1000, taxCents: 190, grossCents: 1190, currency: 'EUR', originalNetCents: null, originalTaxCents: null, exchangeRate: null,
    category: 'other', projectId: null, projects: [], iban: null, note: null, format: 'other', fileName: 'a.pdf', fileType: 'application/pdf',
    paidOn: null, paidCents: null, discardedReason: null, createdAt: '2026-01-01 00:00:00', ...p,
  } as IncomingInvoice
}

describe('customerFigures', () => {
  it('sums what is open and overdue and skips drafts and cancellations', () => {
    expect(customerFigures([
      invoice({ state: 'open', grossCents: 1000, paidCents: 300, issueDate: '2026-02-01' }),
      invoice({ state: 'overdue', grossCents: 500, creditedCents: 100, issueDate: '2026-03-01' }),
      invoice({ state: 'paid', grossCents: 800, paidCents: 800, issueDate: '2026-01-01' }),
      invoice({ state: 'draft', status: 'draft', issueDate: null, grossCents: 9999 }),
      invoice({ type: '381', state: 'cancellation', issueDate: '2026-04-01', grossCents: -800 }),
    ])).toEqual({ invoices: 3, openCents: 700 + 400, overdueCents: 400, lastDate: '2026-03-01' })
  })

  it('is empty without invoices', () => {
    expect(customerFigures([])).toEqual({ invoices: 0, openCents: 0, overdueCents: 0, lastDate: null })
  })
})

describe('supplierFigures', () => {
  it('counts open invoices, overdue by due date, and leaves out credits and discarded ones', () => {
    expect(supplierFigures([
      incoming({ status: 'open', grossCents: 1190, dueDate: '2026-05-01', issueDate: '2026-04-01' }),
      incoming({ status: 'open', grossCents: 500, dueDate: '2026-06-30', issueDate: '2026-04-10' }),
      incoming({ status: 'paid', grossCents: 200, issueDate: '2026-03-01' }),
      incoming({ status: 'discarded', grossCents: 999, issueDate: '2026-07-01' }),
      incoming({ kind: 'credit', status: 'open', grossCents: 50, issueDate: '2026-07-02' }),
    ], '2026-06-01')).toEqual({ invoices: 3, openCents: 1690, overdueCents: 1190, lastDate: '2026-04-10' })
  })
})

describe('groupBy', () => {
  it('groups by key in order', () => {
    expect([...groupBy([{ c: 1, n: 'a' }, { c: 2, n: 'b' }, { c: 1, n: 'c' }], x => x.c)]).toEqual([[1, [{ c: 1, n: 'a' }, { c: 1, n: 'c' }]], [2, [{ c: 2, n: 'b' }]]])
  })
})
