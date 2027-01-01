import { describe, expect, it } from 'vitest'
import { amountText, dateText, fold, matchScore, search, SEARCH_PAGES, searchPages, searchWords, limitByGroup, SEARCH_GROUPS, type SearchHit } from '../../shared/lib/search'
import { type SearchData, searchEntries } from '../../server/lib/erp/search'
import type { Customer, IncomingInvoice, InvoiceSummary, SalesDocument } from '../../shared/types/erp'

const customer: Customer = {
  id: 4, kind: 'business', name: 'Müller Bau GmbH', contactName: 'Anna Müller', street: 'Hauptstraße 5', postcode: '48143', city: 'Münster',
  country: 'DE', email: 'anna@example.org', vatId: 'DE123456789', projectId: 1, note: null, archived: false,
}
const invoice = {
  id: 7, type: '380', status: 'final', number: 'R-2026-0003', customerId: 4, customerName: 'Müller Bau GmbH', projectId: null,
  issueDate: '2026-11-20', deliveryDate: '2026-11-20', dueDate: '2026-12-04', netCents: 119000, taxCents: 0, grossCents: 119000, paidCents: 0,
  creditedCents: 0, correction: false, state: 'open', reminderLevel: 0, sentAt: null, precedingNumber: null, cancelledBy: null,
} as InvoiceSummary
const quote = {
  id: 2, kind: 'quote', status: 'sent', number: 'A-2026-0001', customerId: 4, customerName: 'Müller Bau GmbH', customerEmail: null, projectId: null,
  issueDate: '2026-11-01', validUntil: null, deliveryDate: null, note: null, quoteId: null, quoteNumber: null, invoiceId: null, invoiceNumber: null,
  orderId: null, netCents: 50000, taxCents: 0, grossCents: 50000,
} as Omit<SalesDocument, 'lines'>
const incoming = {
  id: 9, supplierId: 3, supplierName: 'Hetzner Online GmbH', status: 'paid', kind: 'invoice', relatedId: null, number: 'R0012345',
  issueDate: '2026-11-02', dueDate: null, netCents: 380, taxCents: 72, grossCents: 452, currency: 'EUR', originalNetCents: null, originalTaxCents: null,
  exchangeRate: null, category: 'hosting', projectId: 1, projects: [{ projectId: 1, shareBp: 10000 }], iban: null, note: 'Storage Box',
  format: 'zugferd', fileName: 'Hetzner_2026-11.pdf', fileType: 'application/pdf', paidOn: '2026-11-03', paidCents: null, discardedReason: null,
  createdAt: '2026-11-02 08:00:00',
} as IncomingInvoice

const data = (over: Partial<SearchData> = {}): SearchData => ({
  customers: [customer], suppliers: [], articles: [], invoices: [invoice], sales: [quote], signatures: [], incoming: [incoming], subscriptions: [], time: [],
  projects: [{ id: 1, name: 'kompanie-app' }], invoiceText: new Map([[7, 'Webseite Relaunch Wartung']]), salesText: new Map(), ...over,
})

describe('search words', () => {
  it('ignores case and accents and splits at spaces', () => {
    expect(fold('Müller Straße')).toBe('muller strasse')
    expect(searchWords('  Müller   2026 ')).toEqual(['muller', '2026'])
    expect(searchWords('   ')).toEqual([])
  })

  it('needs every word and ranks a title start first', () => {
    expect(matchScore(['muller', 'gmbh'], 'Müller Bau GmbH', '')).not.toBeNull()
    expect(matchScore(['muller', 'koln'], 'Müller Bau GmbH', 'Münster')).toBeNull()
    expect(matchScore(['mull'], 'Müller', '')!).toBeGreaterThan(matchScore(['mull'], 'Hans Müller', '')!)
    expect(matchScore(['mull'], 'Hans Müller', '')!).toBeGreaterThan(matchScore(['mull'], 'Bau', 'Müller')!)
  })

  it('writes amounts and dates in the spellings people type', () => {
    expect(amountText(119000)).toBe('1190,00 1.190,00')
    expect(amountText(452)).toBe('4,52')
    expect(dateText('2026-11-20')).toBe('2026-11-20 20.11.2026')
    expect(dateText(null)).toBe('')
  })
})

describe('searching the records', () => {
  const entries = searchEntries(data())

  it('finds an invoice by number, customer, amount, date and position text', () => {
    for (const q of ['R-2026-0003', 'müller rechnung', '1190', '1.190,00', '20.11.2026', 'relaunch', 'offen']) {
      expect(search(entries, q).some(h => h.kind === 'invoice' && h.to === '/erp/invoice?id=7'), q).toBe(true)
    }
  })

  it('finds a customer by contact, place and VAT id and links to the edit form', () => {
    const hits = search(entries, 'anna munster')
    expect(hits[0]).toEqual({ kind: 'customer', title: 'Müller Bau GmbH', detail: 'Anna Müller · 48143 Münster', to: '/erp/customer?id=4' })
    expect(search(entries, 'DE123456789')[0]?.kind).toBe('customer')
  })

  it('finds incoming invoices by supplier, category, note, file and project', () => {
    for (const q of ['hetzner', 'hosting 4,52', 'storage box', 'Hetzner_2026', 'kompanie-app beleg', 'bezahlt']) {
      expect(search(entries, q).some(h => h.kind === 'incoming' && h.to === '/erp/incoming-invoice?id=9'), q).toBe(true)
    }
  })

  it('puts the best match first and keeps the limit', () => {
    expect(search(entries, 'A-2026-0001')[0]?.to).toBe('/erp/sales-document?id=2')
    expect(search(entries, 'müller', 2)).toHaveLength(2)
    expect(search(entries, '')).toEqual([])
    expect(search(entries, 'gibtsnicht')).toEqual([])
  })

  it('names drafts without a number', () => {
    const draft = searchEntries(data({ invoices: [{ ...invoice, number: null, status: 'draft', state: 'draft' }] }))
    expect(search(draft, 'entwurf').find(h => h.kind === 'invoice')?.title).toBe('Rechnungsentwurf')
  })
})

describe('searching pages and settings', () => {
  it('finds settings by words that are not in their title', () => {
    expect(searchPages('iban', ['super'])[0]).toMatchObject({ kind: 'setting', title: 'Bankverbindung', to: '/erp/settings?tab=firma#firma-steuern' })
    expect(searchPages('kleinunternehmer', ['super'])[0]?.title).toBe('Kleinunternehmerregelung')
    expect(searchPages('zertifikat', ['super'])[0]?.to).toBe('/erp/settings?tab=microsoft#microsoft365')
    expect(searchPages('neue rechnung', ['super'])[0]?.to).toBe('/erp/invoice?id=new')
  })

  it('has unique titles and only cockpit paths', () => {
    expect(new Set(SEARCH_PAGES.map(p => p.title)).size).toBe(SEARCH_PAGES.length)
    expect(SEARCH_PAGES.every(p => p.to.startsWith('/'))).toBe(true)
  })
})

describe('ordering the hits', () => {
  const hit = (kind: SearchHit['kind'], title: string): SearchHit => ({ kind, title, detail: '', to: `/${title}` })

  it('puts master data before documents, each group best first', () => {
    const best = [hit('incoming', 'Hetzner R1'), hit('incoming', 'Hetzner R2'), hit('supplier', 'Hetzner'), hit('invoice', 'R-1'), hit('customer', 'Hetzner Kunde')]
    expect(limitByGroup(best).map(h => h.title)).toEqual(['Hetzner Kunde', 'Hetzner', 'R-1', 'Hetzner R1', 'Hetzner R2'])
  })

  it('keeps a supplier even when many documents rank higher', () => {
    const many = [...Array.from({ length: 50 }, (_, i) => hit('incoming', `Beleg ${i}`)), hit('supplier', 'Hetzner')]
    const limited = limitByGroup(many)
    expect(limited[0]).toMatchObject({ kind: 'supplier' })
    expect(limited).toHaveLength(41)
  })

  it('orders the groups of the search window master data first', () => {
    const kinds = Object.keys(SEARCH_GROUPS)
    expect(kinds.indexOf('supplier')).toBeLessThan(kinds.indexOf('incoming'))
    expect(kinds.indexOf('customer')).toBeLessThan(kinds.indexOf('invoice'))
  })
})
