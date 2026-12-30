import { describe, expect, it } from 'vitest'
import { computeEuer, type EuerInput } from '../../shared/lib/euer'
import { kmText, metresFrom, tripCents, tripFromInput, tripTotals } from '../../shared/lib/trips'

const good = { tripOn: '2026-12-01', destination: 'Musterweg 1, Köln', purpose: 'Einrichtung', km: '12,5', roundTrip: true }

describe('trips', () => {
  it('counts 30 cents a kilometre, there and back', () => {
    expect(tripFromInput(good, '2026-12-30')).toEqual({ tripOn: '2026-12-01', customerId: null, destination: 'Musterweg 1, Köln', purpose: 'Einrichtung', metres: 25_000 })
    expect(tripFromInput({ ...good, km: 40, roundTrip: false, customerId: 3 }, '2026-12-30')).toMatchObject({ metres: 40_000, customerId: 3 })
    expect(tripCents(25_000)).toBe(750)
    expect(tripCents(12_340)).toBe(370)
    expect(kmText(12_500)).toBe('12,5\u00A0km')
    expect(metresFrom('12,345')).toBeNull()
  })
  it('refuses what is missing or cannot be', () => {
    const wrong = (more: object) => tripFromInput({ ...good, ...more }, '2026-12-30')
    expect(wrong({ tripOn: '' })).toContain('Datum')
    expect(wrong({ tripOn: '2026-12-31' })).toContain('Zukunft')
    expect(wrong({ destination: ' ' })).toContain('Ziel')
    expect(wrong({ purpose: '' })).toContain('Anlass')
    expect(wrong({ km: '0' })).toContain('Kilometer')
    expect(wrong({ km: '4000' })).toContain('5.000')
    expect(wrong({ customerId: 'x' })).toContain('Kunde')
  })
  it('goes into the EÜR as an expense and a deposit', () => {
    const none = { tangibleCents: 0, intangibleCents: 0, gwgCents: 0, poolCents: 0, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0 }
    const input: EuerInput = { year: 2026, receivedCents: 0, invoices: [], vatPayments: [], depreciation: none, contributedCents: 0, withdrawnCents: 0, entries: [],
      trips: tripTotals([{ metres: 25_000, amountCents: 750 }, { metres: 10_000, amountCents: 300 }]) }
    const result = computeEuer(input)
    expect(result).toMatchObject({ expenseCents: 1050, depositsCents: 1050, profitCents: -1050 })
    expect(result.rows.find(r => r.key === 'privateCar')).toMatchObject({ line: 72, items: [{ label: '2 Fahrten, 35\u00A0km', to: '/erp/trips?year=2026' }] })
  })
})
