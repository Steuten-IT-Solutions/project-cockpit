import { describe, expect, it } from 'vitest'
import { activeNav, NAV_GROUPS, navIcon, QUICK_ACTIONS, SETTINGS_ITEM } from '../../shared/lib/navigation'
import { SEARCH_PAGES } from '../../shared/lib/search'

describe('activeNav', () => {
  it('finds the item of a list page', () => {
    expect(activeNav('/erp/invoices')).toBe('/erp/invoices')
    expect(activeNav('/erp/invoices?filter=unpaid')).toBe('/erp/invoices')
  })

  it('maps detail pages to their list', () => {
    expect(activeNav('/erp/invoice')).toBe('/erp/invoices')
    expect(activeNav('/erp/sales-document')).toBe('/erp/sales')
    expect(activeNav('/erp/incoming-invoice')).toBe('/erp/incoming')
    expect(activeNav('/project')).toBe('/projects')
    expect(activeNav('/installation')).toBe('/projects')
    expect(activeNav('/erp/customer')).toBe('/erp/customers')
    expect(activeNav('/erp/supplier')).toBe('/erp/suppliers')
    expect(activeNav('/erp/article')).toBe('/erp/articles')
  })

  it('treats the start page and a trailing slash correctly', () => {
    expect(activeNav('/')).toBe('/')
    expect(activeNav('/erp')).toBe('/')
    expect(activeNav('/erp/time/')).toBe('/erp/time')
    expect(activeNav('/erp/settings#postfach')).toBe('/erp/settings')
  })

  it('returns null for pages outside the navigation', () => {
    expect(activeNav('/more')).toBeNull()
    expect(activeNav('/erp/unknown')).toBeNull()
  })
})

describe('navigation lists', () => {
  const items = NAV_GROUPS.flatMap(g => g.items).concat(SETTINGS_ITEM)

  it('has every target once and Lucide icons', () => {
    expect(new Set(items.map(i => i.to)).size).toBe(items.length)
    expect([...items, ...QUICK_ACTIONS].every(i => i.icon.startsWith('i-lucide-'))).toBe(true)
  })

  it('can be found by the global search', () => {
    const pages = new Set(SEARCH_PAGES.map(p => p.to.split('?')[0]))
    expect(items.filter(i => !pages.has(i.to)).map(i => i.to)).toEqual([])
  })
})

describe('navIcon', () => {
  it('gives the icon of the area', () => {
    expect(navIcon('/erp/invoice')).toBe('i-lucide-receipt-text')
    expect(navIcon('/erp/settings')).toBe('i-lucide-settings')
    expect(navIcon('/more')).toBeNull()
  })
})
