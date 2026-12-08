import { describe, expect, it } from 'vitest'
import { effectivePrice, priceApplies, priceFor, priceState } from '../../shared/lib/prices'
import { priceFromBody } from '../../server/lib/erp/forms'

const article = { unitPriceCents: 10000 }
const entry = (id: number, customerId: number | null, unitPriceCents: number, validFrom: string | null = null, validUntil: string | null = null, categoryId: number | null = null) =>
  ({ id, customerId, categoryId, unitPriceCents, validFrom, validUntil })
/** Customer 5 is in category 1 ("Privat"), customer 6 in none. */
const c5 = { customerId: 5, categoryId: 1 }
const c6 = { customerId: 6, categoryId: null }

describe('price list', () => {
  it('uses the article price without entries', () => {
    expect(effectivePrice(article, [], c5, '2026-12-08')).toEqual({ unitPriceCents: 10000, source: 'article', priceId: null })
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
    expect(effectivePrice(article, prices, c5, '2026-12-08')).toEqual({ unitPriceCents: 8000, source: 'customer', priceId: 2 })
    expect(effectivePrice(article, prices, c6, '2026-12-08')).toEqual({ unitPriceCents: 9000, source: 'list', priceId: 1 })
    expect(effectivePrice(article, prices, null, '2026-12-08')).toEqual({ unitPriceCents: 9000, source: 'list', priceId: 1 })
    // After its end date the customer pays the general price again.
    expect(effectivePrice(article, prices, c5, '2027-01-01').priceId).toBe(1)
  })

  it('puts the category price between the customer price and the general one', () => {
    const prices = [entry(1, null, 16000), entry(2, null, 10000, null, null, 1), entry(3, 5, 9000, null, '2026-12-31')]
    expect(effectivePrice(article, prices, c5, '2026-12-08')).toEqual({ unitPriceCents: 9000, source: 'customer', priceId: 3 })
    expect(effectivePrice(article, prices, c5, '2027-01-01')).toEqual({ unitPriceCents: 10000, source: 'category', priceId: 2 })
    // Without the category, or without a customer, the category price does not apply.
    expect(effectivePrice(article, prices, c6, '2027-01-01')).toEqual({ unitPriceCents: 16000, source: 'list', priceId: 1 })
    expect(effectivePrice(article, prices, null, '2027-01-01').source).toBe('list')
    expect(effectivePrice(article, [entry(2, null, 10000, null, null, 1)], c6, '2027-01-01').source).toBe('article')
  })

  it('finds the category of the chosen customer', () => {
    const customers = [{ id: 5, categoryId: 1 }, { id: 6, categoryId: null }]
    expect(priceFor('5', customers)).toEqual(c5)
    expect(priceFor(6, customers)).toEqual(c6)
    expect(priceFor('', customers)).toBeNull()
    expect(priceFor(9, customers)).toEqual({ customerId: 9, categoryId: null })
  })

  it('takes the entry that started last, then the newest', () => {
    const prices = [entry(1, null, 9000), entry(2, null, 9500, '2027-01-01'), entry(3, null, 9900, '2027-01-01')]
    expect(effectivePrice(article, prices, null, '2026-12-31').priceId).toBe(1)
    expect(effectivePrice(article, prices, null, '2027-01-01').priceId).toBe(3)
  })

  it('checks the form', () => {
    expect(priceFromBody({ price: '80,00', customerId: '5', validUntil: '2027-12-31' }, [5]))
      .toEqual({ customerId: 5, categoryId: null, unitPriceCents: 8000, validFrom: null, validUntil: '2027-12-31', note: null })
    expect(priceFromBody({ price: '80', customerId: null }, [5])).toMatchObject({ customerId: null, categoryId: null, unitPriceCents: 8000 })
    expect(priceFromBody({ price: '80', customerId: 7 }, [5])).toBe('Unbekannter Kunde.')
    expect(priceFromBody({ price: '100', categoryId: 1 }, [5], [1])).toMatchObject({ customerId: null, categoryId: 1 })
    expect(priceFromBody({ price: '100', categoryId: 2 }, [5], [1])).toBe('Unbekannte Kundenkategorie.')
    expect(priceFromBody({ price: '100', customerId: 5, categoryId: 1 }, [5], [1])).toMatch(/entweder/)
    expect(priceFromBody({ price: 'abc' }, [])).toBe('Der Preis muss ein Betrag wie 49,90 sein.')
    expect(priceFromBody({ price: '1', validFrom: '2027-02-01', validUntil: '2027-01-01' }, [])).toBe('Das Enddatum liegt vor dem Startdatum.')
    expect(priceFromBody({ price: '1', validUntil: '31.12.2027' }, [])).toBe('Das Enddatum ist ungültig.')
  })
})
