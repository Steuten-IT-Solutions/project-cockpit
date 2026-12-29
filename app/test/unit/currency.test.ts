import { describe, expect, it } from 'vitest'
import { euroParts, euroPending, incomingAmount, pendingEuros, pendingText } from '../../shared/lib/erp'
import { incomingFromBody } from '../../server/lib/erp/forms'

describe('invoices in another currency', () => {
  it('splits the euro amount like the invoice', () => {
    expect(euroParts(8000, 10000, 0)).toEqual({ netCents: 8000, taxCents: 0 })
    // 100 $ net + 19 $ tax, 101,15 € debited: 85,00 € + 16,15 €.
    expect(euroParts(10115, 10000, 1900)).toEqual({ netCents: 8500, taxCents: 1615 })
    expect(euroParts(500, 0, 0)).toEqual({ netCents: 500, taxCents: 0 })
  })

  it('stores the euros entered and keeps the amounts of the invoice', () => {
    const body = { number: 'INV-1', issueDate: '2026-11-03', net: '100', tax: '0', category: 'software', currency: 'USD', euroGross: '80,00' }
    expect(incomingFromBody(body, [])).toMatchObject({ netCents: 8000, taxCents: 0, grossCents: 8000, currency: 'USD', originalNetCents: 10000, originalTaxCents: 0, exchangeRate: 1.25 })
    expect(incomingFromBody({ ...body, currency: 'JPY' }, [])).toBe('Unbekannte Währung.')
    expect(incomingFromBody({ ...body, currency: undefined }, [])).toMatchObject({ netCents: 10000, currency: 'EUR', exchangeRate: null, originalNetCents: null })
  })

  it('takes an invoice whose euro amount is not known yet', () => {
    const body = { number: 'INV-1', issueDate: '2026-12-28', net: '20', tax: '3,80', category: 'hosting', currency: 'USD', euroGross: ' ' }
    const pending = incomingFromBody(body, [])
    expect(pending).toMatchObject({ netCents: 0, taxCents: 0, grossCents: 0, originalNetCents: 2000, originalTaxCents: 380, exchangeRate: null })
    if (typeof pending === 'string') throw new Error(pending)
    expect(euroPending(pending)).toBe(true)
    // A typo or 0 is refused, not taken for "unknown".
    expect(incomingFromBody({ ...body, euroGross: '0' }, [])).toMatch(/Betrag in Euro/)
    expect(incomingFromBody({ ...body, euroGross: 'x' }, [])).toMatch(/Betrag in Euro/)
    // An invoice over 0 has nothing left to fill in.
    expect(euroPending({ currency: 'USD', grossCents: 0, originalNetCents: 0, originalTaxCents: 0 })).toBe(false)
  })

  it('names what is missing in a sum of euros', () => {
    const usd = { id: 1, supplierName: 'US Inc.', number: '9', issueDate: '2026-12-27', kind: 'invoice', currency: 'USD', grossCents: 0, originalNetCents: 2000, originalTaxCents: 380 }
    const known = { ...usd, id: 2, grossCents: 2040 }
    expect(incomingAmount(usd)).toBe('23,80\u00a0USD')
    expect(incomingAmount(known, -1)).toBe('-20,40\u00a0€')
    const list = pendingEuros([usd, known, { ...usd, id: 3, kind: 'credit', originalNetCents: 1000, originalTaxCents: 0 }, { ...usd, id: 4, currency: 'GBP' }])
    expect(list.map(p => p.cents)).toEqual([2380, -1000, 2380])
    expect(pendingText(list)).toBe('13,80\u00a0USD + 23,80\u00a0GBP')
    expect(pendingText([])).toBe('')
  })
})
