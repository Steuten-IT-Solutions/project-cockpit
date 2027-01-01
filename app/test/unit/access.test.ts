import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canAccess, canOpen, keepsSuper, pageArea, parseRoles, rolesFromInput, storeRoles, suggestUsername } from '../../shared/lib/access'
import { NAV_GROUPS, navFor, QUICK_ACTIONS, quickActionsFor, SETTINGS_ITEM } from '../../shared/lib/navigation'
import { pagesFor } from '../../shared/lib/search'
import { apiArea } from '../../server/lib/access'

describe('roles', () => {
  it('reads and writes the stored list', () => {
    expect(parseRoles('sales,super,unknown')).toEqual(['super', 'sales'])
    expect(parseRoles('')).toEqual([])
    expect(parseRoles(null)).toEqual([])
    expect(storeRoles(['purchasing', 'sales'])).toBe('sales,purchasing')
  })

  it('checks the roles of a form', () => {
    expect(rolesFromInput(['purchasing', 'sales'])).toEqual(['sales', 'purchasing'])
    expect(rolesFromInput([])).toEqual([])
    expect(rolesFromInput(['admin'])).toBeNull()
    expect(rolesFromInput('super')).toBeNull()
    expect(rolesFromInput([1])).toBeNull()
  })

  it('grants super everything and the others their own area', () => {
    expect(canAccess(['super'], 'sales')).toBe(true)
    expect(canAccess(['super'], 'purchasing')).toBe(true)
    expect(canAccess(['sales'], 'sales')).toBe(true)
    expect(canAccess(['sales'], 'purchasing')).toBe(false)
    expect(canAccess(['sales', 'purchasing'], 'super')).toBe(false)
    expect(canAccess([], 'user')).toBe(true)
    expect(canAccess([], 'sales')).toBe(false)
  })
})

describe('pages', () => {
  it('belong to the areas', () => {
    expect(pageArea('/erp/invoice?id=3')).toBe('sales')
    expect(pageArea('/erp/invoices')).toBe('sales')
    expect(pageArea('/erp/time/')).toBe('sales')
    expect(pageArea('/erp/incoming-invoice?id=1')).toBe('purchasing')
    expect(pageArea('/costs')).toBe('purchasing')
    expect(pageArea('/erp/reports')).toBe('super')
    expect(pageArea('/erp/vat')).toBe('super')
    expect(pageArea('/erp/assets')).toBe('super')
    expect(pageArea('/erp/annual')).toBe('super')
    expect(pageArea('/erp/asset?id=1')).toBe('super')
    expect(pageArea('/erp/settings?tab=benutzer')).toBe('super')
    expect(pageArea('/projects')).toBe('super')
    expect(pageArea('/')).toBe('user')
    expect(pageArea('/more')).toBe('user')
    expect(pageArea('/invite?token=x')).toBe('public')
    expect(pageArea('/oauth/authorize?client_id=x')).toBe('public')
    expect(pageArea('/bestaetigen?token=x')).toBe('public')
    expect(pageArea('/widerruf')).toBe('public')
    expect(pageArea('/connections')).toBe('user')
    expect(pageArea('/calendar')).toBe('user')
    // Not a prefix match on letters: /erp/invoicesX is unknown, so super.
    expect(pageArea('/erp/invoicesx')).toBe('super')
    expect(pageArea('/something-new')).toBe('super')
  })

  it('filter the navigation, the quick actions and the search', () => {
    const labels = (roles: Parameters<typeof navFor>[0]) => navFor(roles).flatMap(g => g.items.map(i => i.label))
    expect(labels(['super'])).toEqual(NAV_GROUPS.flatMap(g => g.items.map(i => i.label)))
    expect(labels(['sales'])).toEqual(['Start', 'Rechnungen', 'Angebote & AB', 'Aufträge', 'Unterschriften', 'Bestellungen', 'Wiederkehrend', 'Kunden', 'Artikel', 'Zahlungsbedingungen', 'Kundenkategorien', 'Zeiten'])
    expect(labels(['purchasing'])).toEqual(['Start', 'Ablage', 'Eingangsrechnungen', 'Lieferanten', 'Kosten'])
    expect(canOpen(['sales', 'purchasing'], SETTINGS_ITEM.to)).toBe(false)
    expect(quickActionsFor(['super'])).toEqual(QUICK_ACTIONS)
    expect(quickActionsFor(['purchasing']).map(a => a.label)).toEqual(['Ablegen'])
    expect(pagesFor(['purchasing']).some(p => p.kind === 'setting')).toBe(false)
    expect(pagesFor(['sales']).some(p => p.to === '/erp/incoming')).toBe(false)
  })
})

describe('apiArea', () => {
  it('maps request paths, closed by default', () => {
    expect(apiArea('/api/erp/invoices/3/pdf?download=1')).toBe('sales')
    expect(apiArea('/api/erp/incoming/mail/4')).toBe('purchasing')
    expect(apiArea('/api/erp/mailbox/fetch')).toBe('purchasing')
    expect(apiArea('/api/erp/mailbox')).toBe('super')
    expect(apiArea('/api/erp/settings')).toBe('super')
    expect(apiArea('/api/users/2/disable')).toBe('super')
    expect(apiArea('/api/login/code')).toBe('public')
    expect(apiArea('/api/invite/confirm')).toBe('public')
    expect(apiArea('/api/badges')).toBe('user')
    // Served by the Nuxt Icon module, not a file in server/api.
    expect(apiArea('/api/_nuxt_icon/lucide.json?icons=house')).toBe('public')
    expect(apiArea('/api/something-new')).toBe('super')
    expect(apiArea('/erp/invoices')).toBeNull()
    expect(apiArea('/_receiver/report')).toBeNull()
  })

  it('cannot be tricked by spelling', () => {
    expect(apiArea('/api/erp/%69nvoices')).toBe('sales')
    expect(apiArea('/API/erp/settings')).toBe('super')
    expect(apiArea('//api//erp/settings')).toBe('super')
    expect(apiArea('/api/erp/invoices/../settings')).toBe('super')
    expect(apiArea('/api/erp/invoices/%2e%2e/settings')).toBe('super')
    expect(apiArea('/api/session/../erp/settings')).toBe('super')
    expect(apiArea('/api/%E0%A4%A')).toBe('super')
    expect(apiArea('/api/loginx')).toBe('super')
  })

  // Every route file under server/api with the area the middleware enforces for it. A new route
  // fails here until it is added, which is the moment to decide who may use it.
  it('lists the area of every API route', () => {
    const root = join(import.meta.dirname, '../../server/api')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name))
        else files.push(relative(root, join(dir, entry.name)))
      }
    }
    walk(root)
    const byArea: Record<string, string[]> = {}
    for (const file of files.sort()) {
      const path = `/api/${file.replace(/\.(get|post|put|delete)\.ts$/, '').replace(/(^|\/)index$/, '').replace(/\[[^\]]+\]/g, '1')}`.replace(/\/$/, '')
      const area = apiArea(path)!
      ;(byArea[area] ??= []).push(file)
    }
    expect(byArea.public).toEqual([
      'calendar-feed/[token].get.ts', 'confirm/file.get.ts', 'confirm/index.get.ts', 'confirm/index.post.ts', 'invite/confirm.post.ts', 'invite/index.get.ts', 'invite/start.post.ts', 'login.post.ts', 'login/code.post.ts', 'logout.post.ts',
      'oauth/authorize.get.ts', 'session.get.ts', 'setup/confirm.post.ts', 'setup/index.get.ts', 'setup/start.post.ts', 'withdrawal.post.ts',
    ])
    expect(byArea.user).toEqual(['badges.get.ts', 'calendar/blocker.delete.ts', 'calendar/customer-events.get.ts', 'calendar/customers.get.ts', 'calendar/event-customer.put.ts', 'calendar/event-kind.put.ts', 'calendar/event-order.delete.ts', 'calendar/event-order.get.ts', 'calendar/event-order.post.ts', 'calendar/event-order.put.ts', 'calendar/event-orders.get.ts', 'calendar/event.delete.ts', 'calendar/event.get.ts', 'calendar/event.put.ts', 'calendar/events.get.ts', 'calendar/events.post.ts', 'calendar/feed.delete.ts', 'calendar/feed.post.ts', 'calendar/index.get.ts', 'calendar/index.put.ts', 'calendar/sources/[id].delete.ts', 'calendar/sources/[id].put.ts', 'calendar/sources/[id]/unhide.post.ts', 'calendar/sources/index.post.ts', 'calendar/sync.post.ts', 'connections/[id]/revoke.post.ts', 'connections/index.get.ts', 'erp/overview.get.ts', 'erp/search.get.ts', 'oauth/consent.post.ts'])
    expect(byArea.purchasing).toEqual(expect.arrayContaining(['costs/index.get.ts', 'erp/inbox/index.post.ts', 'erp/incoming/[id]/file.get.ts', 'erp/mailbox/fetch.post.ts', 'erp/suppliers/index.post.ts']))
    expect(byArea.purchasing!.every(f => /^(costs|erp\/inbox|erp\/incoming|erp\/suppliers|erp\/mailbox\/fetch)/.test(f))).toBe(true)
    expect(byArea.sales!.every(f => /^erp\/(invoices|sales|signatures|subscriptions|customers|customer-categories|catalog|payment-terms|time|app-orders)\//.test(f))).toBe(true)
    expect(byArea.super).toEqual(expect.arrayContaining(['dashboard.get.ts', 'erp/settings.put.ts', 'erp/report.get.ts', 'erp/export.get.ts', 'erp/vat/index.get.ts', 'erp/vat/returns.post.ts', 'erp/assets/index.get.ts', 'erp/euer/index.get.ts', 'erp/trips/index.get.ts', 'erp/trips/index.post.ts', 'erp/trips/[id].put.ts', 'erp/trips/[id].delete.ts', 'erp/annual/index.get.ts', 'erp/annual/index.put.ts', 'erp/annual/check.post.ts', 'erp/annual/send.post.ts', 'erp/annual/transmissions/[id].get.ts', 'erp/annual/transmissions/[id]/xml.get.ts', 'erp/euer/paid-from.post.ts', 'erp/euer/entries/index.post.ts', 'erp/euer/entries/[id].delete.ts', 'erp/euer/invoices/[id].put.ts', 'erp/assets/index.post.ts', 'erp/assets/[id].put.ts', 'erp/assets/[id].delete.ts', 'erp/vat/elster/send.post.ts', 'erp/vat/elster/certificate.post.ts', 'erp/vat/elster/index.put.ts',
      'erp/graph/index.put.ts', 'erp/mailbox/index.put.ts', 'erp/bank/index.post.ts', 'erp/bank/[id]/match.post.ts', 'erp/bank/files/[id].get.ts', 'erp/logo.post.ts', 'push/subscribe.post.ts', 'users/index.post.ts', 'users/[id]/invite.post.ts']))
    expect(files.length).toBe(Object.values(byArea).flat().length)
  })
})

describe('keepsSuper', () => {
  it('needs an active super user afterwards', () => {
    expect(keepsSuper([{ roles: ['super'], active: true }, { roles: ['sales'], active: true }])).toBe(true)
    expect(keepsSuper([{ roles: ['super'], active: false }, { roles: ['sales'], active: true }])).toBe(false)
    expect(keepsSuper([{ roles: ['sales', 'purchasing'], active: true }])).toBe(false)
    expect(keepsSuper([])).toBe(false)
  })
})

describe('suggestUsername', () => {
  it('joins first and last name like the existing usernames', () => {
    expect(suggestUsername('Christian', 'Steuten')).toBe('ChristianSteuten')
    expect(suggestUsername(' Jürgen ', 'Groß')).toBe('JuergenGross')
    expect(suggestUsername('Anne Marie', 'Müller-Lüdenscheidt')).toBe('AnneMarieMuellerLuedenscheidt')
    expect(suggestUsername('José', "O'Brien")).toBe('JoseOBrien')
    expect(suggestUsername('anna', 'von der Heide')).toBe('AnnaVonDerHeide')
    expect(suggestUsername('Anna', '')).toBe('Anna')
    expect(suggestUsername('', '')).toBe('')
    expect(suggestUsername('x'.repeat(40), 'y'.repeat(40))).toHaveLength(64)
  })
})
