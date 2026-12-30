import { describe, expect, it } from 'vitest'
import { annualVatXml, euerXml } from '../../server/lib/erp/annualXml'
import { annualDueDate, annualVat, type AnnualVatFields, businessFromInput, vatOutcome } from '../../shared/lib/annual'
import type { Asset, AssetYear } from '../../shared/lib/assets'
import { computeEuer, type EuerInput } from '../../shared/lib/euer'

// The yearly returns. What the XML must look like was checked with ERiC itself (its licence keeps
// it out of the repository); these tests keep it that way.

const month = (kz46: number, kz84: number, filedCents: number | null, lines: { vatCase: string, baseCents: number | null }[]) => {
  const kz47 = Math.round(kz46 * 19)
  const kz85 = Math.round(kz84 * 19)
  return { fields: { kz46, kz47, kz84, kz85, kz83: kz47 + kz85 }, lines, filedCents }
}

describe('annualVat', () => {
  it('adds the months up, cuts the bases once and ends at zero when all months are filed', () => {
    const f = annualVat([
      month(18, 90, 342 + 1710, [{ vatCase: 'eu', baseCents: 1848 }, { vatCase: 'foreign', baseCents: 9050 }]),
      month(18, 0, 342, [{ vatCase: 'eu', baseCents: 1860 }, { vatCase: 'none', baseCents: 5000 }]),
    ], 123_499)
    expect(f).toEqual({ revenueEuro: 1234, euEuro: 37, euTaxCents: 684, otherEuro: 90, otherTaxCents: 1710, taxCents: 2394, prepaidCents: 2394, finalCents: 0 })
    expect(vatOutcome(f)).toContain('Nichts mehr zu zahlen')
  })
  it('leaves the tax of a month that was not filed to be paid', () => {
    const f = annualVat([month(0, 100, null, []), month(0, 100, 2000, [])], 0)
    expect(f).toMatchObject({ taxCents: 3800, prepaidCents: 2000, finalCents: 1800 })
    expect(vatOutcome(f)).toContain('18,00')
    expect(vatOutcome({ ...f, finalCents: -100 })).toContain('zurück')
  })
})

describe('annualDueDate and businessFromInput', () => {
  it('moves a deadline on a weekend to Monday', () => {
    expect(annualDueDate(2026)).toBe('2027-08-02') // 31 July 2027 is a Saturday
    expect(annualDueDate(2027)).toBe('2028-07-31')
  })
  it('reads the business', () => {
    expect(businessFromInput({ businessType: ' IT ', businessStartedOn: '2026-06-01' }, '2026-12-30')).toEqual({ businessType: 'IT', businessStartedOn: '2026-06-01' })
    expect(businessFromInput({ businessType: '', businessStartedOn: '' }, '2026-12-30')).toEqual({ businessType: null, businessStartedOn: null })
    expect(businessFromInput({ businessStartedOn: '2027-06-01' }, '2026-12-30')).toContain('Datum')
  })
})

const base = {
  year: 2026, elsterTaxNumber: '5337050001234', manufacturerId: '12345', productName: 'Test ERP', productVersion: '1.0', test: true, businessType: 'IT & Beratung',
  address: { company: 'Muster IT', ownerName: 'Erika Maria Muster', street: 'Musterweg 1a', postcode: '48143', city: 'Münster', phone: null, email: 'info@example.org' },
}

describe('annualVatXml', () => {
  const fields: AnnualVatFields = { revenueEuro: 0, euEuro: 37, euTaxCents: 703, otherEuro: 90, otherTaxCents: 1710, taxCents: 2413, prepaidCents: 2413, finalCents: 0 }
  it('writes the lines of a small business with § 13b tax', () => {
    const xml = annualVatXml({ ...base, fields, corrected: false, businessStartedOn: '2026-06-01' })
    for (const part of ['<DatenArt>USt</DatenArt>', '<Testmerker>700000004</Testmerker>', '<Empfaenger id="F">5337</Empfaenger>', '<E3001001>IT &amp; Beratung</E3001001>', '<E3001401>01.06-31.12</E3001401>',
      '<E3104701>0</E3104701>', '<E3102205>37</E3102205>', '<E3102206>7,03</E3102206>', '<E3102504>17,10</E3102504>', '<E3011101>24,13</E3011101>', '<E3011401>0,00</E3011401>']) expect(xml).toContain(part)
    // Line 21 must stay empty for a small business; no line 3 without a correction.
    expect(xml).not.toContain('E3002203')
    expect(xml).not.toContain('E3000601')
  })
  it('marks a correction, a real return and a whole year', () => {
    const xml = annualVatXml({ ...base, test: false, fields: { ...fields, euEuro: 0, euTaxCents: 0 }, corrected: true, businessStartedOn: '2025-06-01' })
    expect(xml).toContain('<E3000601>1</E3000601>')
    expect(xml).not.toContain('Testmerker')
    expect(xml).not.toContain('E3001401')
    expect(xml).not.toContain('E3102205')
  })
  it('refuses a wrong tax number', () => {
    expect(() => annualVatXml({ ...base, elsterTaxNumber: '1', fields, corrected: false, businessStartedOn: null })).toThrow('Steuernummer')
  })
})

describe('euerXml', () => {
  const none = { tangibleCents: 0, intangibleCents: 0, gwgCents: 0, poolCents: 0, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0 }
  const input: EuerInput = { year: 2026, receivedCents: 100_000, invoices: [], vatPayments: [], depreciation: none, contributedCents: 0, withdrawnCents: 0,
    entries: [{ id: 1, year: 2026, line: 'homeOffice', label: '10 Tage', amountCents: 6000 }] }
  const laptop = { asset: { id: 1, name: 'Laptop', kind: 'tangible', method: 'digital', acquiredOn: '2026-07-01', costCents: 90_000 } as unknown as Asset,
    year: { bookStartCents: 0, additionCents: 90_000, depreciationCents: 90_000, disposalBookCents: 0, bookEndCents: 0 } as unknown as AssetYear }

  it('writes sums, names and the asset list', () => {
    const xml = euerXml({ ...base, result: computeEuer({ ...input, depreciation: { ...none, tangibleCents: 90_000 } }), assets: [laptop] })
    for (const part of ['<E6000016>Muster</E6000016>', '<E6000011>Erika Maria</E6000011>', '<E6001201>1000,00</E6001201>', '<E6006405>60,00</E6006405>', '<E6005301>960,00</E6005301>',
      '<E6007202>40,00</E6007202>', '<E6006601>0,00</E6006601>', '<AVEUER>', '<E6007351>Laptop</E6007351>', '<E6007366>01.07.2026</E6007366>', '<E6007372>900,00</E6007372>']) expect(xml).toContain(part)
  })
  it('leaves the asset list out without assets and refuses a minus where the form knows none', () => {
    expect(euerXml({ ...base, result: computeEuer(input), assets: [] })).not.toContain('AVEUER')
    const wrong = computeEuer({ ...input, entries: [{ id: 1, year: 2026, line: 'deposits', label: 'x', amountCents: -100 }] })
    expect(() => euerXml({ ...base, result: wrong, assets: [] })).toThrow('Einlagen')
  })
})
