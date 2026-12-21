import { describe, expect, it } from 'vitest'
import { assetFromForm, assetToForm, assetYear, decliningRateBp, depreciationSchedule, depreciationTotals, emptyAssetForm, formFromInvoice, suggestMethod, yearWarnings, type Asset } from '../../shared/lib/assets'

// Depreciation (AfA) of fixed assets: the amounts below are worked out by hand.

const base: Asset = {
  id: 1, name: 'Laptop', kind: 'tangible', origin: 'purchase', incomingInvoiceId: null, acquiredOn: '2026-06-15', costCents: 360000, netCents: 302521,
  method: 'linear', usefulLifeMonths: 36, privateShareBp: 0, disposedOn: null, disposalKind: null, proceedsCents: null, note: null,
}

describe('depreciation schedule', () => {
  it('writes off linearly by month, starting with the month of acquisition', () => {
    const s = depreciationSchedule(base)
    // June to December are 7 of 36 months; the last 5 months fall into 2029.
    expect(s.map(y => [y.year, y.depreciationCents, y.bookEndCents])).toEqual([[2026, 70000, 290000], [2027, 120000, 170000], [2028, 120000, 50000], [2029, 50000, 0]])
    expect(s[0]).toMatchObject({ bookStartCents: 0, additionCents: 360000 })
    expect(s[1]).toMatchObject({ bookStartCents: 290000, additionCents: 0 })
  })

  it('writes off GWG and one-year computer hardware in full in the first year', () => {
    expect(depreciationSchedule({ ...base, method: 'gwg', costCents: 59500 })).toEqual([
      { year: 2026, bookStartCents: 0, additionCents: 59500, depreciationCents: 59500, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0 },
    ])
    const digital = depreciationSchedule({ ...base, method: 'digital', acquiredOn: '2026-12-20', costCents: 150000, privateShareBp: 2000 })
    expect(digital).toHaveLength(1)
    // 20 % private use of the year's depreciation is a private withdrawal.
    expect(digital[0]).toMatchObject({ depreciationCents: 150000, privateUseCents: 30000, bookEndCents: 0 })
  })

  it('writes off the pool by fifths, whatever happens to the asset', () => {
    const s = depreciationSchedule({ ...base, method: 'pool', costCents: 100001, acquiredOn: '2026-12-30', disposedOn: '2027-03-01', proceedsCents: 30000 })
    expect(s.map(y => y.depreciationCents)).toEqual([20000, 20000, 20001, 20000, 20000])
    expect(s.map(y => y.year)).toEqual([2026, 2027, 2028, 2029, 2030])
    expect(s[1]).toMatchObject({ proceedsCents: 30000, disposalBookCents: 0, bookEndCents: 60001 })
  })

  it('declines by 30 % and switches to linear once that is more', () => {
    expect(decliningRateBp(36)).toBe(3000)
    expect(decliningRateBp(240)).toBe(1500)
    const s = depreciationSchedule({ ...base, method: 'declining', costCents: 1000000, usefulLifeMonths: 120, acquiredOn: '2026-01-10' })
    expect(s.slice(0, 3).map(y => y.depreciationCents)).toEqual([300000, 210000, 147000])
    // 2033: 30 % of 82.354 would be 24.706, the rest over 36 months gives 27.451.
    expect(s.find(y => y.year === 2033)!.depreciationCents).toBe(27451)
    expect(s.at(-1)).toMatchObject({ year: 2035, depreciationCents: 27451, bookEndCents: 0 })
    expect(s.reduce((sum, y) => sum + y.depreciationCents, 0)).toBe(1000000)
  })

  it('stops with the month of disposal and expenses the book value left', () => {
    const s = depreciationSchedule({ ...base, costCents: 120000, acquiredOn: '2026-01-01', disposedOn: '2027-06-30', proceedsCents: 50000 })
    expect(s).toEqual([
      { year: 2026, bookStartCents: 0, additionCents: 120000, depreciationCents: 40000, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 80000 },
      { year: 2027, bookStartCents: 80000, additionCents: 0, depreciationCents: 20000, disposalBookCents: 60000, proceedsCents: 50000, privateUseCents: 0, bookEndCents: 0 },
    ])
  })

  it('keeps a written-off asset listed until it is disposed of', () => {
    const s = depreciationSchedule({ ...base, method: 'gwg', costCents: 50000, disposedOn: '2028-02-01', proceedsCents: 10000 })
    expect(s.map(y => [y.year, y.depreciationCents, y.proceedsCents])).toEqual([[2026, 50000, 0], [2027, 0, 0], [2028, 0, 10000]])
    expect(assetYear(base, 2025)).toBeNull()
    expect(assetYear(base, 2027)?.depreciationCents).toBe(120000)
  })
})

describe('choosing the method', () => {
  it('suggests by the net amount and the category', () => {
    expect(suggestMethod(25000, 'hardware', false)).toBeNull()
    expect(suggestMethod(25001, 'other', false)).toBe('gwg')
    expect(suggestMethod(80000, 'hardware', false)).toBe('gwg')
    expect(suggestMethod(80001, 'hardware', false)).toBe('digital')
    expect(suggestMethod(80001, 'office', false)).toBe('linear')
    expect(suggestMethod(90000, 'office', true)).toBe('pool')
    expect(suggestMethod(100001, 'office', true)).toBe('linear')
  })

  it('warns when the pool is used for only part of a year', () => {
    const a = (name: string, netCents: number, method: Asset['method'], acquiredOn = '2026-07-01') => ({ name, netCents, method, acquiredOn })
    expect(yearWarnings([a('Monitor', 40000, 'gwg'), a('Stuhl', 60000, 'gwg')], 2026)).toEqual([])
    const warnings = yearWarnings([a('Monitor', 40000, 'pool'), a('Stuhl', 60000, 'gwg'), a('Server', 300000, 'linear'), a('Maus', 2000, 'gwg'), a('Alt', 60000, 'gwg', '2025-07-01')], 2026)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Stuhl')
  })
})

describe('asset form', () => {
  const form = { name: ' Laptop ', kind: 'tangible', origin: 'purchase', acquiredOn: '2026-06-15', cost: '1.499,00', net: '1.259,66', method: 'digital', usefulLife: '', privateShare: '10', incomingInvoiceId: '7' }

  it('reads a valid form', () => {
    expect(assetFromForm(form)).toEqual({
      name: 'Laptop', kind: 'tangible', origin: 'purchase', incomingInvoiceId: 7, acquiredOn: '2026-06-15', costCents: 149900, netCents: 125966, method: 'digital',
      usefulLifeMonths: null, privateShareBp: 1000, disposedOn: null, disposalKind: null, proceedsCents: null, note: null,
    })
    expect(assetFromForm({ ...form, method: 'linear', usefulLife: '13' })).toMatchObject({ usefulLifeMonths: 156 })
    expect(assetFromForm({ ...form, disposedOn: '2027-01-02', disposalKind: 'sold', proceeds: '' })).toMatchObject({ disposedOn: '2027-01-02', proceedsCents: 0 })
  })

  it('refuses what the law does not allow', () => {
    expect(assetFromForm({ ...form, method: 'gwg' })).toContain('bis 800 € netto')
    expect(assetFromForm({ ...form, method: 'pool', net: '1.000,01', cost: '1.190,01' })).toContain('bis 1.000 € netto')
    expect(assetFromForm({ ...form, method: 'linear', net: '200,00', cost: '238,00' })).toContain('einfach eine Ausgabe')
    expect(assetFromForm({ ...form, method: 'linear' })).toContain('Nutzungsdauer')
    expect(assetFromForm({ ...form, method: 'declining', usefulLife: '3', acquiredOn: '2025-06-30' })).toContain('01.07.2025')
    expect(assetFromForm({ ...form, method: 'declining', usefulLife: '3', kind: 'intangible' })).toContain('beweglichen')
    expect(assetFromForm({ ...form, privateShare: '95' })).toContain('90 %')
    expect(assetFromForm({ ...form, net: '1.600,00' })).toContain('nicht höher')
    expect(assetFromForm({ ...form, disposedOn: '2026-01-01', disposalKind: 'sold' })).toContain('vor der Anschaffung')
    expect(assetFromForm({ ...form, disposedOn: '2027-01-01', disposalKind: 'withdrawn' })).toContain('Teilwert')
    expect(assetFromForm({ ...form, origin: 'contribution' })).toContain('keine Eingangsrechnung')
    expect(assetFromForm({ ...form, kind: 'boat' })).toContain('Art')
  })
})

describe('totals', () => {
  it('sums by what the EÜR asks for', () => {
    const year = (depreciationCents: number, more: Partial<{ disposalBookCents: number, proceedsCents: number, privateUseCents: number, bookEndCents: number }> = {}) => ({
      year: 2026, bookStartCents: 0, additionCents: 0, depreciationCents, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0, ...more,
    })
    expect(depreciationTotals([
      { asset: { kind: 'tangible', method: 'linear' }, year: year(100, { bookEndCents: 900 }) },
      { asset: { kind: 'tangible', method: 'digital' }, year: year(50, { privateUseCents: 5 }) },
      { asset: { kind: 'intangible', method: 'linear' }, year: year(30) },
      { asset: { kind: 'tangible', method: 'gwg' }, year: year(20) },
      { asset: { kind: 'tangible', method: 'pool' }, year: year(10, { proceedsCents: 7, bookEndCents: 40 }) },
      { asset: { kind: 'tangible', method: 'linear' }, year: year(0, { disposalBookCents: 60 }) },
    ])).toEqual({ tangibleCents: 150, intangibleCents: 30, gwgCents: 20, poolCents: 10, disposalBookCents: 60, proceedsCents: 7, privateUseCents: 5, bookEndCents: 940 })
  })
})

describe('asset forms', () => {
  it('fills a form from an invoice and back from an asset', () => {
    const invoice = { id: 9, supplierName: 'Cyberport', number: 'R-1', issueDate: '2026-07-01', netCents: 125966, grossCents: 149900, category: 'hardware', suggestion: 'digital' as const }
    const form = formFromInvoice(invoice, true)
    expect(form).toMatchObject({ name: 'Cyberport R-1', kind: 'tangible', incomingInvoiceId: '9', cost: '1499,00', net: '1259,66', method: 'digital' })
    expect(formFromInvoice(invoice, false).cost).toBe('1259,66')
    const read = assetFromForm({ ...form })
    expect(read).toMatchObject({ costCents: 149900, netCents: 125966, incomingInvoiceId: 9 })
    expect(assetToForm({ ...base, usefulLifeMonths: 18, privateShareBp: 1250, proceedsCents: 5 })).toMatchObject({ usefulLife: '1,5', privateShare: '12,5', proceeds: '0,05', cost: '3600,00' })
    expect(emptyAssetForm().method).toBe('gwg')
  })
})
