import { describe, expect, it } from 'vitest'
import { candidates, isOwnTransfer, type MatchBooking, type MatchInvoice, nameWords, showForPrivate, suggest, type SupplierHints } from '../../server/lib/erp/bankMatch'

const booking = (b: Partial<MatchBooking>): MatchBooking => ({ id: 1, amountCents: -2380, bookingDate: '2026-12-01', counterpartyName: null,
  counterpartyIban: null, creditorId: null, purpose: null, bookingText: null, ...b })
const invoice = (i: Partial<MatchInvoice>): MatchInvoice => ({ id: 1, supplierId: 1, supplierName: 'Hosting & Mehr GmbH', kind: 'invoice', number: 'RE-2026-4711',
  issueDate: '2026-11-25', dueDate: '2026-12-09', grossCents: 2380, currency: 'EUR', originalNetCents: null, originalTaxCents: null, iban: null, ...i })
const none = new Map<number, SupplierHints>()

describe('nameWords', () => {
  it('drops legal forms and short words', () => {
    expect(nameWords('Hosting & Mehr GmbH')).toEqual(['HOSTING', 'MEHR'])
    expect(nameWords('Müller Co. KG')).toEqual(['MUELLER'])
    expect(nameWords('AG')).toEqual([])
  })
})

describe('candidates', () => {
  it('scores number, amount, account and name', () => {
    const b = booking({ purpose: 'Rechnung RE 2026/4711', counterpartyName: 'HOSTING UND MEHR', counterpartyIban: 'DE89370400440532013000' })
    const [c] = candidates(b, [invoice({ iban: 'DE89370400440532013000' })], none)
    expect(c!.score).toBe(50 + 40 + 35 + 20)
    expect(c!.reasons).toEqual(['Rechnungsnummer im Verwendungszweck', 'gleicher Betrag', 'bekanntes Konto des Lieferanten', 'Name des Lieferanten'])
  })

  it('knows creditor ids from earlier assignments', () => {
    const hints = new Map([[1, { ibans: [], creditorIds: ['DE98ZZZ09999999999'] }]])
    expect(candidates(booking({ creditorId: 'DE98ZZZ09999999999' }), [invoice({})], hints)[0]!.reasons).toContain('bekanntes Konto des Lieferanten')
  })

  it('matches debits to invoices and credits to credit notes only', () => {
    const invoices = [invoice({ id: 1 }), invoice({ id: 2, kind: 'credit' })]
    expect(candidates(booking({}), invoices, none).map(c => c.invoiceId)).toEqual([1])
    expect(candidates(booking({ amountCents: 2380 }), invoices, none).map(c => c.invoiceId)).toEqual([2])
  })

  it('takes a close amount as a weak hint and lowers far dates', () => {
    expect(candidates(booking({ amountCents: -2450 }), [invoice({})], none)[0]!.reasons).toEqual(['ähnlicher Betrag'])
    // Exact amount but half a year later: 40 − 30.
    expect(candidates(booking({ bookingDate: '2027-06-01' }), [invoice({})], none)[0]!.score).toBe(10)
    // Short numbers are not looked for.
    expect(candidates(booking({ purpose: 'Abo 12', amountCents: -100 }), [invoice({ number: '12' })], none)).toEqual([])
  })

  it('offers a dollar invoice without euros by the supplier, but never by an amount', () => {
    const usd = invoice({ currency: 'USD', grossCents: 0, originalNetCents: 2000, originalTaxCents: 380 })
    // 1 € is close to 0 €, but the euro amount is unknown, not 0.
    expect(candidates(booking({ amountCents: -100 }), [usd], none)).toEqual([])
    const b = booking({ amountCents: -2040, counterpartyName: 'HOSTING MEHR' })
    const [c] = candidates(b, [usd], none)
    expect(c).toMatchObject({ score: 20, reasons: ['Euro-Betrag noch offen', 'Name des Lieferanten'] })
    expect(showForPrivate(c!)).toBe(true)
    expect(suggest([b], [usd], none).get(1)!.suggestion).toBeNull()
    // The name alone is not enough for an invoice in euros.
    expect(showForPrivate(candidates(booking({ amountCents: -9000, counterpartyName: 'HOSTING MEHR' }), [invoice({})], none)[0]!)).toBe(false)
  })
})

describe('suggest', () => {
  it('suggests a sure candidate and each invoice only once', () => {
    const invoices = [invoice({ id: 1, number: 'A-1001' }), invoice({ id: 2, number: 'A-1002', issueDate: '2026-12-01' })]
    const result = suggest([
      booking({ id: 10, purpose: 'A-1001', counterpartyName: 'Hosting' }),
      booking({ id: 11, purpose: 'A-1002', counterpartyName: 'Hosting' }),
    ], invoices, none)
    expect(result.get(10)!.suggestion?.invoiceId).toBe(1)
    expect(result.get(11)!.suggestion?.invoiceId).toBe(2)
  })

  it('suggests nothing when two invoices fit equally well', () => {
    const invoices = [invoice({ id: 1, number: 'X-1' }), invoice({ id: 2, number: 'X-2' })]
    const result = suggest([booking({ id: 10, counterpartyName: 'Hosting' })], invoices, none)
    expect(result.get(10)!.suggestion).toBeNull()
    expect(result.get(10)!.candidates).toHaveLength(2)
  })

  it('needs the amount or the number, not only the name', () => {
    const result = suggest([booking({ id: 10, amountCents: -9999, counterpartyName: 'Hosting', counterpartyIban: 'DE1' })], [invoice({ iban: 'DE1' })], none)
    expect(result.get(10)!.suggestion).toBeNull()
  })
})

describe('isOwnTransfer', () => {
  const own = { ibans: ['DE75512108001245126199'], names: ['Steuten IT Solutions', 'Christian Steuten'] }
  it('spots pockets, own accounts and the owner', () => {
    expect(isOwnTransfer(booking({ counterpartyIban: 'DE75512108001245126199' }), own)).toBe(true)
    expect(isOwnTransfer(booking({ counterpartyName: 'CHRISTIAN STEUTEN' }), own)).toBe(true)
    expect(isOwnTransfer(booking({ purpose: 'To pocket Umsatzsteuer' }), own)).toBe(true)
    expect(isOwnTransfer(booking({ counterpartyName: 'Hosting & Mehr GmbH', purpose: 'RE-2026-4711' }), own)).toBe(false)
    expect(isOwnTransfer(booking({ counterpartyName: 'Christian Müller' }), own)).toBe(false)
  })
})
