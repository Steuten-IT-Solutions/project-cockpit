// Roles and what they may open. Pure, so it is unit tested, and shared: the server enforces it
// on every API request (server/lib/access.ts), the browser uses it only to hide what a user
// may not open (menu, tiles, search). Hiding is a convenience; the server check is the guard.

/** super: everything. purchasing (Einkauf) and sales (Verkauf): their part of the ERP. */
export type Role = 'super' | 'purchasing' | 'sales'

export const ROLES: Record<Role, { label: string, description: string }> = {
  super: { label: 'Super', description: 'Alle Rechte, auch Benutzer, Einstellungen, Auswertung und Betrieb' },
  sales: { label: 'Verkauf', description: 'Rechnungen, Angebote & Aufträge, Wiederkehrend, Kunden, Artikel, Zeiten' },
  purchasing: { label: 'Einkauf', description: 'Eingangsrechnungen mit Postfach, Lieferanten, Kosten' },
}

const ROLE_ORDER: Role[] = ['super', 'sales', 'purchasing']

/**
 * What a page or request needs: a role, 'user' (anyone logged in) or 'public' (no login, e.g.
 * the login itself). A user's roles grant their own area; super grants every area.
 */
export type Area = Role | 'user' | 'public'

/** Roles as stored in users.roles ("super,sales"); unknown names are dropped. */
export function parseRoles(stored: string | null | undefined): Role[] {
  const names = new Set((stored ?? '').split(',').map(r => r.trim()))
  return ROLE_ORDER.filter(r => names.has(r))
}

/** The roles of a form or request body, checked; null if the value is not a list of known roles. */
export function rolesFromInput(value: unknown): Role[] | null {
  if (!Array.isArray(value) || !value.every(v => typeof v === 'string' && v in ROLES)) return null
  return ROLE_ORDER.filter(r => value.includes(r))
}

export function storeRoles(roles: Role[]): string {
  return ROLE_ORDER.filter(r => roles.includes(r)).join(',')
}

export function roleLabels(roles: Role[]): string {
  return roles.length === 0 ? 'Keine Rolle' : roles.map(r => ROLES[r].label).join(', ')
}

export function canAccess(roles: Role[], area: Area): boolean {
  if (area === 'public' || area === 'user') return true
  return roles.includes('super') || roles.includes(area)
}

// Path prefixes of each area. A prefix matches the path itself and everything below it
// ("/erp/invoice" matches "/erp/invoice" and "/erp/invoice/…", not "/erp/invoices"; that one
// is listed on its own). Whatever is not listed needs super: new pages and routes are closed
// until someone decides who may open them.

const SALES_PAGES = ['/erp/invoices', '/erp/invoice', '/erp/sales', '/erp/sales-document', '/erp/orders', '/erp/order', '/erp/signatures', '/erp/sign', '/erp/subscriptions', '/erp/app-orders',
  '/erp/customers', '/erp/customer', '/erp/articles', '/erp/article', '/erp/payment-terms', '/erp/customer-categories', '/erp/time']
const PURCHASING_PAGES = ['/erp/inbox', '/erp/incoming', '/erp/incoming-invoice', '/erp/suppliers', '/erp/supplier', '/costs']
/** Start page and "Mehr" adapt to the roles; "Verbundene Apps" and "Mein Kalender" show only the user's own. */
const USER_PAGES = ['/', '/erp', '/more', '/connections', '/calendar']
/** /oauth/authorize: the consent page of the MCP server; it sends to the login itself.
    /bestaetigen and /widerruf: for customers, from the link in an e-mail. */
const PUBLIC_PAGES = ['/login', '/setup', '/invite', '/oauth/authorize', '/bestaetigen', '/widerruf']

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

function clean(path: string): string {
  return path.split(/[?#]/)[0]!.replace(/(.)\/$/, '$1')
}

/** The area of a page of the app, e.g. "/erp/invoice?id=3" → sales. */
export function pageArea(path: string): Area {
  const p = clean(path)
  if (PUBLIC_PAGES.some(prefix => matches(p, prefix))) return 'public'
  if (USER_PAGES.includes(p)) return 'user'
  if (SALES_PAGES.some(prefix => matches(p, prefix))) return 'sales'
  if (PURCHASING_PAGES.some(prefix => matches(p, prefix))) return 'purchasing'
  return 'super'
}

export function canOpen(roles: Role[], path: string): boolean {
  return canAccess(roles, pageArea(path))
}

/** The record kinds of the global search and the area each one belongs to. */
export const SEARCH_KIND_AREA: Record<string, Area> = {
  page: 'user', setting: 'super', customer: 'sales', invoice: 'sales', quote: 'sales', order: 'sales', job: 'sales',
  subscription: 'sales', time: 'sales', article: 'sales', incoming: 'purchasing', supplier: 'purchasing', project: 'super',
}

/**
 * Whether changing or disabling users leaves at least one super user who can log in. `after` is
 * every user as it would be after the change; active = not disabled and set up (has a password).
 */
export function keepsSuper(after: { roles: Role[], active: boolean }[]): boolean {
  return after.some(u => u.active && u.roles.includes('super'))
}

/**
 * The username suggested from first and last name, written like the owner's "ChristianSteuten":
 * each word with a capital letter, joined without spaces or hyphens. Umlauts are written out
 * ("Jürgen Groß" → "JuergenGross"), other accents dropped, anything but letters and digits
 * removed. At most 64 characters (the username rule); '' if nothing is left.
 */
export function suggestUsername(firstName: string, lastName: string): string {
  const plain = `${firstName} ${lastName}`
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/\p{M}/gu, '')
  return plain.split(/[^A-Za-z0-9]+/)
    .filter(w => w !== '')
    .map(w => w[0]!.toUpperCase() + w.slice(1))
    .join('')
    .slice(0, 64)
}
