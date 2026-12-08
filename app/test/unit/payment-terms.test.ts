import { describe, expect, it } from 'vitest'
import { openAmount } from '../../shared/lib/erp'
import { conditionsFor, conditionsText, skontoCents, skontoDate, skontoFromForm, skontoPercentText, skontoShares } from '../../shared/lib/paymentTerms'
import { paymentTermFromBody } from '../../server/lib/erp/forms'
import type { PaymentTerm } from '../../shared/types/erp'

const term = (id: number, paymentDays: number, skontoBp: number | null, skontoDays: number | null, isDefault = false, archived = false): PaymentTerm =>
  ({ id, name: `T${id}`, paymentDays, skontoBp, skontoDays, isDefault, archived })

describe('payment terms and Skonto', () => {
  it('computes Skonto like the PHP side (half up to cents)', () => {
    expect(skontoCents(61900, 200)).toBe(1238)
    expect(skontoCents(12345, 250)).toBe(309) // 308.625 → 309
    expect(skontoCents(100, 250)).toBe(3) // 2.5 → 3
    expect(skontoCents(61900, null)).toBe(0)
    expect(skontoDate('2026-11-20', { skontoBp: 200, skontoDays: 7 })).toBe('2026-11-27')
    expect(skontoDate('2026-11-20', { skontoBp: null, skontoDays: null })).toBeNull()
  })

  it('describes terms in words', () => {
    expect(conditionsText({ paymentDays: 14, skontoBp: null, skontoDays: null })).toBe('14 Tage ohne Abzug')
    expect(conditionsText({ paymentDays: 0, skontoBp: null, skontoDays: null })).toBe('sofort ohne Abzug')
    expect(conditionsText({ paymentDays: 30, skontoBp: 200, skontoDays: 10 })).toBe('10 Tage 2 % Skonto, 30 Tage ohne Abzug')
    expect(skontoPercentText(250)).toBe('2,5')
    expect(skontoPercentText(null)).toBe('')
  })

  it('checks the Skonto fields', () => {
    expect(skontoFromForm('', '', 14)).toEqual({ skontoBp: null, skontoDays: null })
    expect(skontoFromForm('2', '7', 14)).toEqual({ skontoBp: 200, skontoDays: 7 })
    expect(skontoFromForm(2.5, 7, 14)).toEqual({ skontoBp: 250, skontoDays: 7 })
    expect(skontoFromForm('2', '', 14)).toBe('Bitte die Skontofrist in Tagen angeben.')
    expect(skontoFromForm('2', '20', 14)).toBe('Die Skontofrist darf nicht länger als das Zahlungsziel sein.')
    expect(skontoFromForm('100', '7', 14)).toBe('Das Skonto muss unter 100 % liegen.')
    expect(skontoFromForm('abc', '7', 14)).toBe('Das Skonto muss eine Prozentzahl wie 2 oder 2,5 sein.')
  })

  it('checks a payment term', () => {
    expect(paymentTermFromBody({ name: '2 % 7 Tage', paymentDays: 30, skontoPercent: '2', skontoDays: '7', isDefault: true }))
      .toEqual({ name: '2 % 7 Tage', paymentDays: 30, skontoBp: 200, skontoDays: 7, isDefault: true })
    expect(paymentTermFromBody({ name: '', paymentDays: 14 })).toContain('Bezeichnung')
    expect(paymentTermFromBody({ name: 'x', paymentDays: 200 })).toBe('Das Zahlungsziel muss zwischen 0 und 120 Tagen liegen.')
  })

  it('chooses the customer term, then the default, then the settings', () => {
    const terms = [term(1, 14, null, null, true), term(2, 30, 200, 10), term(3, 60, null, null, false, true)]
    expect(conditionsFor(terms, 2, 21)).toEqual({ paymentDays: 30, skontoBp: 200, skontoDays: 10 })
    expect(conditionsFor(terms, null, 21)).toEqual({ paymentDays: 14, skontoBp: null, skontoDays: null })
    // An archived term falls back to the default.
    expect(conditionsFor(terms, 3, 21).paymentDays).toBe(14)
    expect(conditionsFor([], null, 21)).toEqual({ paymentDays: 21, skontoBp: null, skontoDays: null })
  })

  it('counts deducted Skonto as settled', () => {
    expect(openAmount({ grossCents: 61900, paidCents: 60662, skontoPaidCents: 1238 })).toBe(0)
    expect(openAmount({ grossCents: 61900, paidCents: 60662 })).toBe(1238)
  })
})

describe('Skonto and VAT (§ 17 UStG)', () => {
  const line = (unitPriceCents: number, vatRate: number) => ({ quantityMilli: 1000, unitPriceCents, discountBp: 0, vatRate })

  it('takes the VAT out of the Skonto for one rate', () => {
    // 1.000 € net + 190 € VAT = 1.190 €; 2 % Skonto = 23,80 € = 20,00 € net + 3,80 € VAT.
    expect(skontoShares([line(100000, 19)], 2380)).toEqual([{ vatRate: 19, netCents: 2000, taxCents: 380 }])
  })

  it('splits by the gross amount of each rate and adds up exactly', () => {
    const lines = [line(10000, 19), line(10000, 7), line(5000, 0)]
    // Gross 119 + 107 + 50 = 276 €; 3 % = 8,28 €.
    const shares = skontoShares(lines, 828)
    expect(shares.reduce((s, x) => s + x.netCents + x.taxCents, 0)).toBe(828)
    expect(shares).toEqual([
      { vatRate: 19, netCents: 300, taxCents: 57 },
      { vatRate: 7, netCents: 300, taxCents: 21 },
      { vatRate: 0, netCents: 150, taxCents: 0 },
    ])
  })

  it('is all net for a small business', () => {
    expect(skontoShares([line(60000, 0)], 1200)).toEqual([{ vatRate: 0, netCents: 1200, taxCents: 0 }])
    expect(skontoShares([line(60000, 0)], 0)).toEqual([])
  })
})
