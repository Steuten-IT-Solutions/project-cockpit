import { describe, expect, it } from 'vitest'
import { addressCountryLine, COUNTRY_CODES, countryItems, countryName } from '../../shared/lib/countries'

describe('countries', () => {
  it('has every code once, in the ISO form', () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length)
    expect(COUNTRY_CODES.length).toBe(249)
    expect(COUNTRY_CODES.every(c => /^[A-Z]{2}$/.test(c))).toBe(true)
  })

  it('names countries in German', () => {
    expect(countryName('DE')).toBe('Deutschland')
    expect(countryName('GB')).toBe('Vereinigtes Königreich')
  })

  it('puts Germany first and keeps an unknown stored code', () => {
    const items = countryItems()
    expect(items[0]).toEqual({ value: 'DE', label: 'Deutschland' })
    expect(items).toHaveLength(249)
    expect(countryItems('XK').at(-1)).toEqual({ value: 'XK', label: 'Kosovo' })
    expect(countryItems('AT')).toHaveLength(249)
  })

  it('prints the country below the address only for a buyer abroad, in the document language', () => {
    expect(addressCountryLine('DE', 'DE', 'de')).toBeNull()
    expect(addressCountryLine('AT', 'DE', 'de')).toBe('ÖSTERREICH')
    expect(addressCountryLine('GB', 'DE', 'en')).toBe('UNITED KINGDOM')
  })
})
