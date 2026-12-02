import { describe, expect, it } from 'vitest'
import { fileContent } from '../../server/lib/mcp/documents'
import { germanNumber, linesToForm } from '../../server/lib/mcp/drafts'
import { centsNamed, inRange, matchesText, page, withEuro } from '../../server/lib/mcp/shape'
import { Args } from '../../server/lib/mcp/tools'

describe('tool output', () => {
  it('adds euro texts next to amounts in cents, also nested', () => {
    expect(withEuro({ grossCents: 123456, name: 'x', lines: [{ netCents: -50 }], sums: { openCents: 0 } })).toEqual({
      grossCents: 123456, grossEur: '1.234,56 €', name: 'x', lines: [{ netCents: -50, netEur: '-0,50 €' }], sums: { openCents: 0, openEur: '0,00 €' },
    })
    expect(withEuro({ paidCents: null })).toEqual({ paidCents: null })
  })

  it('pages lists', () => {
    const items = Array.from({ length: 120 }, (_, i) => i)
    expect(page(items, new Args({}))).toMatchObject({ total: 120, offset: 0, count: 50 })
    expect(page(items, new Args({ limit: 10, offset: 115 }))).toEqual({ total: 120, offset: 115, count: 5, items: [115, 116, 117, 118, 119] })
    expect(() => page(items, new Args({ limit: 500 }))).toThrow('höchstens 200')
  })

  it('filters by date range and words', () => {
    expect(inRange('2026-05-01', '2026-01-01', '2026-12-31')).toBe(true)
    expect(inRange('2026-05-01', '2026-06-01', null)).toBe(false)
    expect(inRange(null, null, null)).toBe(true)
    expect(inRange(null, '2026-01-01', null)).toBe(false)
    expect(matchesText(['Kunde GmbH', 'Berlin'], 'kunde berlin')).toBe(true)
    expect(matchesText(['Kunde GmbH', null], 'kunde hamburg')).toBe(false)
    expect(matchesText(['Ärger'], 'ärger')).toBe(true)
    expect(matchesText([], null)).toBe(true)
  })
})

describe('cents in other names', () => {
  it('renames listed keys to …Cents, also nested', () => {
    expect(centsNamed({ revenue: 5, name: 'x', months: [{ invoiced: 1, month: 1 }], limits: { previousYear: 2 } }, new Set(['revenue', 'invoiced', 'previousYear'])))
      .toEqual({ revenueCents: 5, name: 'x', months: [{ invoicedCents: 1, month: 1 }], limits: { previousYearCents: 2 } })
    expect(withEuro({ cents: 100 })).toEqual({ cents: 100, eur: '1,00 €' })
  })
})

describe('file content', () => {
  const text = async () => ({ text: 'Rechnung 42', source: 'pdf' as const, problem: null })
  it('gives text, images and PDFs', async () => {
    const pdf = await fileContent(Buffer.from('%PDF-1.4'), 'application/pdf', 'a.pdf', 'cockpit://x/1', text)
    expect(pdf.items).toEqual([
      { type: 'text', text: 'Text von a.pdf:\nRechnung 42' },
      { type: 'resource', resource: { uri: 'cockpit://x/1', mimeType: 'application/pdf', blob: Buffer.from('%PDF-1.4').toString('base64') } },
    ])
    const xml = await fileContent(Buffer.from('<Invoice/>'), 'application/xml', 'a.xml', 'u', text)
    expect(xml.items).toEqual([{ type: 'text', text: 'Text von a.xml:\n<Invoice/>' }])
    const photo = await fileContent(Buffer.from('png'), 'image/png', 'a.png', 'u', async () => ({ text: '', source: null, problem: 'nicht eingerichtet' }))
    expect(photo).toEqual({ items: [{ type: 'image', data: Buffer.from('png').toString('base64'), mimeType: 'image/png' }], text: null, problem: 'nicht eingerichtet' })
  })
})

describe('draft input', () => {
  it('writes numbers the German way, so 1.125 stays one and an eighth', () => {
    expect(germanNumber(1.125)).toBe('1,125')
    expect(germanNumber(90)).toBe('90')
    expect(germanNumber('49,90')).toBe('49,90')
    expect(germanNumber(Number.NaN)).toBeNaN()
    expect(linesToForm([{ name: 'A', quantity: 1.5, price: 90.5, vatRate: 0 }])).toEqual([{ name: 'A', quantity: '1,5', price: '90,5', discount: '', vatRate: 0 }])
    expect(linesToForm([{ name: 'B', quantity: 1, price: 1, discount: 12.5 }])).toEqual([{ name: 'B', quantity: '1', price: '1', discount: '12,5' }])
    expect(linesToForm('x')).toBe('x')
  })
})
