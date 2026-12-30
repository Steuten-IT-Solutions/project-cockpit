import { describe, expect, it } from 'vitest'
import { attentionItems, firstNameOf, greeting, openTaskCount, type AttentionInput, type OpenTasks } from '../../shared/lib/start'

const empty: AttentionInput = { hasSettings: true, drafts: 0, incomingDueSoon: 0, overdueList: [], mailWaiting: 0, appOrders: 0, bugReports: 0, alerts: [], testSystems: [], projects: [] }

describe('attentionItems', () => {
  it('names test systems in their alerts', () => {
    const alerts = [{ id: 1, kompanie: 'org/a', alertKey: 'silent', installationId: 'x' }, { id: 2, kompanie: 'org/a', alertKey: 'silent', installationId: 'y' }]
    expect(attentionItems({ ...empty, alerts, testSystems: ['x'] }).map(i => i.detail)).toEqual(['Testsystem · Kein Lebenszeichen', 'Kein Lebenszeichen'])
  })

  it('is empty when nothing needs attention', () => {
    expect(attentionItems(empty)).toEqual([])
    expect(attentionItems({ ...empty, projects: [{ id: 1, name: 'site', ciStatus: 'completed', ciConclusion: 'success' }] })).toEqual([])
  })

  it('lists urgent things first', () => {
    const items = attentionItems({
      ...empty,
      drafts: 2,
      mailWaiting: 1,
      overdueList: [{ id: 7, number: 'R-2026-0003', customerName: 'Müller Bau GmbH', dueDate: '2026-11-20', openCents: 89000, reminderLevel: 2 }],
      alerts: [{ id: 3, kompanie: 'org/kompanie-musterstadt', alertKey: 'stale', installationId: null }],
      projects: [{ id: 5, name: 'kompanie-app', ciStatus: 'completed', ciConclusion: 'failure' }],
    })
    expect(items.map(i => i.key)).toEqual(['invoice-7', 'alert-3', 'ci-5', 'mailbox', 'drafts'])
    expect(items[0]).toMatchObject({ title: 'R-2026-0003 · Müller Bau GmbH', detail: 'fällig seit 20.11.2026 · 1. Mahnung', to: '/erp/invoice?id=7' })
    expect(items[0]!.value).toMatch(/^890,00\s€$/)
    expect(items[1]!.title).toBe('kompanie-musterstadt')
    expect(items[3]!.title).toBe('1 Beleg im Postfach')
    expect(items[4]!.title).toBe('2 Rechnungsentwürfe')
  })

  it('asks for the company data first among the warnings', () => {
    const items = attentionItems({ ...empty, hasSettings: false, incomingDueSoon: 1 })
    expect(items.map(i => i.key)).toEqual(['settings', 'incoming-due'])
  })
})

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greeting(4)).toBe('Guten Abend')
    expect(greeting(5)).toBe('Guten Morgen')
    expect(greeting(11)).toBe('Guten Tag')
    expect(greeting(18)).toBe('Guten Abend')
  })

  it('names the user when the name is known', () => {
    expect(greeting(9, 'Christian')).toBe('Guten Morgen, Christian')
    expect(greeting(9, null)).toBe('Guten Morgen')
  })
})

describe('firstNameOf', () => {
  it('prefers the stored first name', () => {
    expect(firstNameOf({ username: 'admin', firstName: ' Chris ' })).toBe('Chris')
  })

  it('derives a name from the username where it looks like one', () => {
    expect(firstNameOf({ username: 'christian', firstName: null })).toBe('Christian')
    expect(firstNameOf({ username: 'christian.steuten@example.org', firstName: '' })).toBe('Christian')
    expect(firstNameOf({ username: 'JÖRG', firstName: null })).toBe('Jörg')
  })

  it('does not greet roles or codes', () => {
    expect(firstNameOf({ username: 'admin', firstName: null })).toBeNull()
    expect(firstNameOf({ username: 'cs2026', firstName: null })).toBeNull()
    expect(firstNameOf({ username: 'c', firstName: null })).toBeNull()
  })
})

describe('openTaskCount', () => {
  const none: OpenTasks = { alerts: 0, overdueInvoices: 0, mailWaiting: 0, appOrders: 0, bugReports: 0, invoiceDrafts: 0, incomingDueSoon: 0, redCi: 0, missingSettings: false }

  it('is 0 when nothing is to do', () => {
    expect(openTaskCount(none)).toBe(0)
  })

  it('counts every single task, and missing company data once', () => {
    expect(openTaskCount({ alerts: 1, overdueInvoices: 2, mailWaiting: 3, appOrders: 2, bugReports: 1, invoiceDrafts: 4, incomingDueSoon: 5, redCi: 6, missingSettings: true })).toBe(25)
    expect(openTaskCount({ ...none, mailWaiting: 3 })).toBe(3)
  })
})
