// The navigation of the whole app: the sidebar on wide screens, the "Mehr" page with tiles and
// the tab bar on phones all read these lists, so a new page is added in one place only.
// The ERP is the main application; the former cockpit (projects, installations, alerts, costs)
// is the group "Betrieb". Each user sees only what their roles open (navFor, shared/lib/access.ts).

import { canOpen, type Role } from './access'

export interface NavItem {
  to: string
  label: string
  /** A Lucide icon, written as Nuxt UI expects it: "i-lucide-<name>". */
  icon: string
  /** Detail pages that belong to this item, e.g. /erp/invoice to "Rechnungen". */
  also?: string[]
}

export interface NavGroup {
  /** Heading above the group; null for the first group (only "Start"). */
  label: string | null
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  { label: null, items: [{ to: '/', label: 'Start', icon: 'i-lucide-house', also: ['/erp'] }] },
  {
    label: 'Verkauf',
    items: [
      { to: '/erp/invoices', label: 'Rechnungen', icon: 'i-lucide-receipt-text', also: ['/erp/invoice'] },
      { to: '/erp/sales', label: 'Angebote & AB', icon: 'i-lucide-file-pen-line', also: ['/erp/sales-document'] },
      // Orders without a quote (AU-…); the confirmations of quotes (AB-…) belong to the item above.
      { to: '/erp/orders', label: 'Aufträge', icon: 'i-lucide-clipboard-check', also: ['/erp/order'] },
      { to: '/erp/signatures', label: 'Unterschriften', icon: 'i-lucide-signature', also: ['/erp/sign'] },
      { to: '/erp/app-orders', label: 'Bestellungen', icon: 'i-lucide-shopping-cart' },
      { to: '/erp/subscriptions', label: 'Wiederkehrend', icon: 'i-lucide-repeat' },
      { to: '/erp/customers', label: 'Kunden', icon: 'i-lucide-users', also: ['/erp/customer'] },
      { to: '/erp/articles', label: 'Artikel', icon: 'i-lucide-package', also: ['/erp/article'] },
      { to: '/erp/payment-terms', label: 'Zahlungsbedingungen', icon: 'i-lucide-hand-coins' },
      { to: '/erp/customer-categories', label: 'Kundenkategorien', icon: 'i-lucide-tags' },
    ],
  },
  {
    label: 'Einkauf & Zeit',
    items: [
      // The one place to drop any file (pages/erp/inbox.vue); it hands each to its page below.
      { to: '/erp/inbox', label: 'Ablage', icon: 'i-lucide-folder-input' },
      { to: '/erp/incoming', label: 'Eingangsrechnungen', icon: 'i-lucide-inbox', also: ['/erp/incoming-invoice'] },
      { to: '/erp/suppliers', label: 'Lieferanten', icon: 'i-lucide-truck', also: ['/erp/supplier'] },
      { to: '/erp/bank', label: 'Kontoauszüge', icon: 'i-lucide-landmark' },
      { to: '/erp/time', label: 'Zeiten', icon: 'i-lucide-timer' },
      { to: '/erp/trips', label: 'Fahrten', icon: 'i-lucide-car' },
      { to: '/erp/reports', label: 'Auswertung', icon: 'i-lucide-chart-column' },
      { to: '/erp/vat', label: 'Umsatzsteuer', icon: 'i-lucide-landmark' },
      { to: '/erp/annual', label: 'Jahresabschluss', icon: 'i-lucide-calendar-check' },
      { to: '/erp/assets', label: 'Anlagen', icon: 'i-lucide-laptop', also: ['/erp/asset'] },
    ],
  },
  {
    label: 'Betrieb',
    items: [
      { to: '/projects', label: 'Projekte', icon: 'i-lucide-folder-git-2', also: ['/project', '/installation'] },
      { to: '/alerts', label: 'Warnungen', icon: 'i-lucide-triangle-alert' },
      { to: '/erp/update-keys', label: 'Update-Schlüssel', icon: 'i-lucide-key-round' },
      { to: '/bug-reports', label: 'Fehlermeldungen', icon: 'i-lucide-bug' },
      { to: '/costs', label: 'Kosten', icon: 'i-lucide-wallet' },
    ],
  },
]

/** Shown at the foot of the sidebar and as the last tiles of "Mehr". */
export const SETTINGS_ITEM: NavItem = { to: '/erp/settings', label: 'Einstellungen', icon: 'i-lucide-settings' }

/** The things one creates most often: the "+" in the tab bar and the tiles on the start page. */
export const QUICK_ACTIONS: (NavItem & { hint: string })[] = [
  { to: '/erp/invoice?id=new', label: 'Neue Rechnung', hint: 'Entwurf anlegen', icon: 'i-lucide-receipt-text' },
  { to: '/erp/sales-document?id=new&kind=quote', label: 'Angebot', hint: 'für einen Kunden', icon: 'i-lucide-file-pen-line' },
  { to: '/erp/time', label: 'Zeit erfassen', hint: 'auf ein Projekt', icon: 'i-lucide-timer' },
  { to: '/erp/inbox', label: 'Ablegen', hint: 'Beleg, Rechnung, Auszug', icon: 'i-lucide-folder-input' },
]

/**
 * The item a path belongs to, for the highlight in the sidebar and the tab bar: the item itself
 * or one of its detail pages ("also"). Query and hash do not count.
 */
export function activeNav(path: string, items: NavItem[] = NAV_GROUPS.flatMap(g => g.items).concat(SETTINGS_ITEM)): string | null {
  const clean = path.split(/[?#]/)[0]!.replace(/(.)\/$/, '$1')
  for (const item of items) {
    if (item.to === clean || (item.also ?? []).includes(clean)) return item.to
  }
  return null
}

/** The icon of the area a page belongs to, e.g. for the page title; null outside the navigation. */
export function navIcon(path: string): string | null {
  const items = NAV_GROUPS.flatMap(g => g.items).concat(SETTINGS_ITEM)
  const to = activeNav(path, items)
  return items.find(i => i.to === to)?.icon ?? null
}

/** The groups with only the items the roles open; empty groups are left out. */
export function navFor(roles: Role[]): NavGroup[] {
  return NAV_GROUPS.map(g => ({ ...g, items: g.items.filter(i => canOpen(roles, i.to)) })).filter(g => g.items.length > 0)
}

export function quickActionsFor(roles: Role[]): typeof QUICK_ACTIONS {
  return QUICK_ACTIONS.filter(a => canOpen(roles, a.to))
}
