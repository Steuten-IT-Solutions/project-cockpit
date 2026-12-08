import { describe, expect, it } from 'vitest'
import { effectivePrice, priceApplies, priceState } from '../../shared/lib/prices'
import { priceFromBody } from '../../server/lib/erp/forms'

const article = { unitPriceCents: 10000 }
const entry = (id: number, customerId: number | null, unitPriceCents: number, validFrom: string | null = null, validUntil: string | null = null) =>
  ({ id, customerId, unitPriceCents, validFrom, validUntil })

describe('price list', () => {
  it('uses the article price without entries', () => {
    expect(effectivePrice(article, [], 5, '2026-12-08')).toEqual({ unitPriceCents: 10000, source: 'article', priceId: null })
  })

  it('treats both limits as inclusive days', () => {
    const e = entry(1, null, 8000, '2026-12-01', '2026-12-31')
    expect(priceApplies(e, '2026-12-01')).toBe(true)
    expect(priceApplies(e, '2026-12-31')).toBe(true)
    expect(priceApplies(e, '2027-01-01')).toBe(false)
    expect(priceApplies(e, '2026-11-30')).toBe(false)
    expect(priceState(e, '2026-11-30')).toBe('upcoming')
    expect(priceState(e, '2026-12-15')).toBe('active')
    expect(priceState(e, '2027-01-01')).toBe('expired')
  })

  it('prefers the customer price over a general one', () => {
    const prices = [entry(1, null, 9000), entry(2, 5, 8000, null, '2026-12-31')]
    expect(effectivePrice(article, prices, 5, '2026-12-08')).toEqual({ unitPriceCents: 8000, source: 'customer', priceId: 2 })
    expect(effectivePrice(article, prices, 6, '2026-12-08')).toEqual({ unitPriceCents: 9000, source: 'list', priceId: 1 })
    expect(effectivePrice(article, prices, null, '2026-12-08')).toEqual({ unitPriceCents: 9000, source: 'list', priceId: 1 })
    // After its end date the customer pays the general price again.
    expect(effectivePrice(article, prices, 5, '2027-01-01').priceId).toBe(1)
  })

  it('takes the entry that started last, then the newest', () => {
    const prices = [entry(1, null, 9000), entry(2, null, 9500, '2027-01-01'), entry(3, null, 9900, '2027-01-01')]
    expect(effectivePrice(article, prices, null, '2026-12-31').priceId).toBe(1)
    expect(effectivePrice(article, prices, null, '2027-01-01').priceId).toBe(3)
  })

  it('checks the form', () => {
    expect(priceFromBody({ price: '80,00', customerId: '5', validUntil: '2027-12-31' }, [5]))
      .toEqual({ customerId: 5, unitPriceCents: 8000, validFrom: null, validUntil: '2027-12-31', note: null })
    expect(priceFromBody({ price: '80', customerId: null }, [5])).toMatchObject({ customerId: null, unitPriceCents: 8000 })
    expect(priceFromBody({ price: '80', customerId: 7 }, [5])).toBe('Unbekannter Kunde.')
    expect(priceFromBody({ price: 'abc' }, [])).toBe('Der Preis muss ein Betrag wie 49,90 sein.')
    expect(priceFromBody({ price: '1', validFrom: '2027-02-01', validUntil: '2027-01-01' }, [])).toBe('Das Enddatum liegt vor dem Startdatum.')
    expect(priceFromBody({ price: '1', validUntil: '31.12.2027' }, [])).toBe('Das Enddatum ist ungültig.')
  })
})
