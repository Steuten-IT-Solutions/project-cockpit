import { describe, expect, it } from 'vitest'
import { deductedSkonto, handPayment, incomeCandidates, type MatchBooking, type MatchOutgoing, suggestIncome } from '../../server/lib/erp/bankMatch'

const booking = (b: Partial<MatchBooking>): MatchBooking => ({ id: 1, amountCents: 15000, bookingDate: '2026-12-10', counterpartyName: null,
  counterpartyIban: null, creditorId: null, purpose: null, bookingText: null, ...b })
const invoice = (i: Partial<MatchOutgoing>): MatchOutgoing => ({ id: 1, number: 'RE-2026-0007', customerId: 1, customerName: 'Verein Musterstadt e. V.',
  issueDate: '2026-12-01', openCents: 15000, skontoCents: 0, handPayments: [], ...i })
const none = new Map<number, string[]>()

describe('incomeCandidates', () => {
  it('scores number, amount, account and name', () => {
    const [c] = incomeCandidates(booking({ purpose: 'Re. RE 2026 0007', counterpartyName: 'VEREIN MUSTERSTADT', counterpartyIban: 'DE1' }), [invoice({})], new Map([[1, ['DE1']]]))
    expect(c).toEqual({ invoiceId: 1, score: 145, skontoCents: 0,
      reasons: ['Rechnungsnummer im Verwendungszweck', 'gleicher Betrag', 'bekanntes Konto des Kunden', 'Name des Kunden'] })
  })
  it('knows no late payment, but none before the invoice either', () => {
    expect(incomeCandidates(booking({ bookingDate: '2027-11-01' }), [invoice({})], none)[0]!.score).toBe(40)
    expect(incomeCandidates(booking({ bookingDate: '2026-11-01' }), [invoice({})], none)[0]!.score).toBe(10)
  })
  it('recognises the deducted Skonto', () => {
    const offer = invoice({ skontoCents: 300 })
    expect(deductedSkonto(offer, 14700)).toBe(300)
    expect(deductedSkonto(offer, 14701)).toBe(0)
    expect(incomeCandidates(booking({ amountCents: 14700 }), [offer], none)[0]).toMatchObject({ skontoCents: 300, reasons: ['Betrag abzüglich Skonto'] })
  })
  it('leaves debits and settled invoices out', () => {
    expect(incomeCandidates(booking({ amountCents: -15000 }), [invoice({})], none)).toEqual([])
    expect(incomeCandidates(booking({ purpose: 'RE-2026-0007' }), [invoice({ openCents: 0 })], none)).toEqual([])
  })
})

describe('handPayment', () => {
  const paid = [{ id: 5, paidOn: '2026-11-08', amountCents: 15000 }, { id: 6, paidOn: '2026-12-09', amountCents: 15000 }]
  it('finds the nearest payment of the same amount', () => {
    expect(handPayment(invoice({ handPayments: paid }), booking({}))).toBe(6)
    expect(handPayment(invoice({ handPayments: paid }), booking({ amountCents: 1 }))).toBeNull()
  })
  it('takes a payment far away only when the invoice is settled', () => {
    expect(handPayment(invoice({ handPayments: [paid[0]!] }), booking({}))).toBeNull()
    expect(handPayment(invoice({ openCents: 0, handPayments: [paid[0]!] }), booking({}))).toBe(5)
  })
})

describe('suggestIncome', () => {
  it('suggests the sure one and leaves equal ones to the user', () => {
    const both = [invoice({}), invoice({ id: 2, number: 'RE-2026-0008' })]
    expect(suggestIncome([booking({ purpose: 'RE-2026-0008' })], both, none).get(1)!.suggestion?.invoiceId).toBe(2)
    expect(suggestIncome([booking({ counterpartyName: 'Verein Musterstadt' })], both, none).get(1)!.suggestion).toBeNull()
  })
})
