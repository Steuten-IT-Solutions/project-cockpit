import { describe, expect, it } from 'vitest'
import { inRange, matchesText, page, withEuro } from '../../server/lib/mcp/shape'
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
