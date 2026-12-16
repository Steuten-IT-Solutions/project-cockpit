import { describe, expect, it } from 'vitest'
import { elsterText, euroAmount, isElsterTaxNumber, splitName, splitStreet, ustvaXml, UstvaError, type UstvaInput } from '../../server/lib/erp/ustva'

// The expected XML was checked once against the official schema UStVA-2026.xsd and with
// ERiC 45 (EricBearbeiteVorgang with ERIC_VALIDIERE): both accepted it.

const input = (over: Partial<UstvaInput> = {}): UstvaInput => ({
  period: '2026-11', elsterTaxNumber: '5133081508159', economicId: null, manufacturerId: '12345',
  productName: 'Steuten IT Solutions ERP', productVersion: '2026.12', corrected: false, test: true, createdOn: '2026-12-16',
  fields: { kz46: 0, kz47: 0, kz84: 18, kz85: 344, kz83: 344 },
  address: { company: 'Steuten IT Solutions', ownerName: 'Christian Steuten', street: 'Musterstraße 12a', postcode: '47800', city: 'Krefeld', phone: null, email: 'info@example.com' },
  ...over,
})

describe('ustvaXml', () => {
  it('writes the § 13b fields, the total and the tax office', () => {
    const xml = ustvaXml(input())
    expect(xml).toContain('<Testmerker>700000004</Testmerker>')
    expect(xml).toContain('<Empfaenger id="F">5133</Empfaenger>')
    expect(xml).toContain('<Zeitraum>11</Zeitraum>')
    expect(xml).toMatch(/<Kz09>12345<\/Kz09>\s*<Kz83>3\.44<\/Kz83>\s*<Kz84>18<\/Kz84>\s*<Kz85>3\.44<\/Kz85>/u)
    // No input tax for a small business, no EU pair when it is zero, no correction mark.
    expect(xml).not.toMatch(/Kz66|Kz67|Kz46|Kz47|Kz10|WIdNr|<Telefon>/u)
  })

  it('marks a corrected return and writes both pairs, also negative ones', () => {
    const xml = ustvaXml(input({ corrected: true, test: false, economicId: 'DE463748776', fields: { kz46: 10, kz47: 190, kz84: -5, kz85: -95, kz83: 95 } }))
    expect(xml).toMatch(/<WIdNr>DE463748776<\/WIdNr>\s*<Kz09>12345<\/Kz09>\s*<Kz10>1<\/Kz10>\s*<Kz46>10<\/Kz46>\s*<Kz47>1\.90<\/Kz47>\s*<Kz83>0\.95<\/Kz83>\s*<Kz84>-5<\/Kz84>\s*<Kz85>-0\.95<\/Kz85>/u)
    expect(xml).not.toContain('Testmerker')
  })

  it('always writes Kz 83, also as zero', () => {
    expect(ustvaXml(input({ fields: { kz46: 0, kz47: 0, kz84: 0, kz85: 0, kz83: 0 } }))).toContain('<Kz83>0.00</Kz83>')
  })

  it('splits the owner and the address as the schema wants them', () => {
    const xml = ustvaXml(input())
    expect(xml).toMatch(/<Bezeichnung>Steuten IT Solutions<\/Bezeichnung>\s*<Name>Steuten<\/Name>\s*<Vorname>Christian<\/Vorname>\s*<Str>Musterstraße<\/Str>\s*<Hausnummer>12<\/Hausnummer>\s*<HNrZusatz>a<\/HNrZusatz>/u)
    expect(xml).toContain('<DatenLieferant>Steuten IT Solutions;Christian Steuten;;info@example.com;Krefeld;47800;Musterstraße 12a;Deutschland</DatenLieferant>')
  })

  it('escapes text and refuses what ELSTER would reject', () => {
    expect(ustvaXml(input({ address: { ...input().address, company: 'A & B „IT“' } }))).toContain('<Bezeichnung>A &amp; B &quot;IT&quot;</Bezeichnung>')
    expect(() => ustvaXml(input({ elsterTaxNumber: '133/8150/8159' }))).toThrow(UstvaError)
    expect(() => ustvaXml(input({ manufacturerId: '1234' }))).toThrow('fünfstellig')
    expect(() => ustvaXml(input({ period: '2026-13' }))).toThrow(UstvaError)
    expect(() => ustvaXml(input({ address: { ...input().address, city: 'Kraków' } }))).not.toThrow()
    expect(() => ustvaXml(input({ address: { ...input().address, city: 'Łódź' } }))).toThrow('Zeichen')
  })
})

describe('helpers', () => {
  it('formats euro amounts with two decimals', () => {
    expect([0, 5, 344, -95, 123456].map(euroAmount)).toEqual(['0.00', '0.05', '3.44', '-0.95', '1234.56'])
  })

  it('splits streets and names', () => {
    expect(splitStreet('Musterstraße 12a')).toEqual({ street: 'Musterstraße', number: '12', addition: 'a' })
    expect(splitStreet('Am Markt 3')).toEqual({ street: 'Am Markt', number: '3', addition: null })
    expect(splitStreet('Postfach')).toEqual({ street: 'Postfach', number: null, addition: null })
    expect(splitName('Anna Maria Muster')).toEqual({ first: 'Anna Maria', last: 'Muster' })
    expect(splitName('Muster')).toEqual({ first: null, last: 'Muster' })
  })

  it('knows the 13-digit tax number format and cleans text', () => {
    expect(isElsterTaxNumber('5133081508159')).toBe(true)
    expect(isElsterTaxNumber('5133181508159')).toBe(false)
    expect(elsterText('  Steuten –  IT ', 'Name', 50)).toBe('Steuten - IT')
    expect(() => elsterText(' ', 'Name', 50)).toThrow('Name fehlt.')
  })
})
