import type { Area } from '#shared/lib/access'

// Which area each API route belongs to. server/middleware/session.ts checks it before any route
// runs, so a route cannot forget the check. Anything not listed needs super (closed by default);
// a unit test walks server/api and lists the area of every route, so a new route shows up there.

/**
 * No login needed: the login itself, the first setup and the invitation link, and the icons of
 * Nuxt Icon (public Lucide data, needed by the login page too).
 */
const PUBLIC = ['/api/session', '/api/login', '/api/logout', '/api/setup', '/api/invite', '/api/_nuxt_icon',
  // The consent page of the MCP server checks its request before the login (and sends to it).
  '/api/oauth/authorize',
  // The secret calendar address of "Mein Kalender": the token in the path proves who it belongs to.
  '/api/calendar-feed',
  // For customers: confirming by link (the token proves who it is) and the online withdrawal function.
  '/api/confirm', '/api/withdrawal']
/** Anyone logged in; these answer only with what the user's roles allow. */
const USER = ['/api/badges', '/api/erp/overview', '/api/erp/search',
  // Allowing an MCP client and the list of the user's own connections ("Verbundene Apps").
  '/api/oauth/consent', '/api/connections',
  // "Mein Kalender": each user only reaches their own calendars (the routes filter by user).
  '/api/calendar']
const SALES = ['/api/erp/invoices', '/api/erp/sales', '/api/erp/signatures', '/api/erp/subscriptions', '/api/erp/app-orders', '/api/erp/customers', '/api/erp/catalog', '/api/erp/payment-terms', '/api/erp/customer-categories', '/api/erp/time']
/** The mailbox fetch is the button on the incoming invoices page; its settings stay super. */
const PURCHASING = ['/api/erp/incoming', '/api/erp/inbox', '/api/erp/suppliers', '/api/erp/mailbox/fetch', '/api/costs']

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** The area of a request path ("/api/erp/invoices/3/pdf?x" → sales); paths outside /api → null. */
export function apiArea(path: string): Area | null {
  // Decode first, so "/api/erp/%69nvoices" cannot pass for another path; a broken encoding is
  // treated as the strictest area.
  let p: string
  try {
    p = decodeURIComponent(path.split('?')[0]!)
  }
  catch {
    return 'super'
  }
  // Lower case: if the router ever matched routes regardless of case, "/API/…" must not slip past.
  p = p.toLowerCase().replace(/\/+/g, '/').replace(/(.)\/$/, '$1')
  if (!matches(p, '/api')) return null
  // ".." would let the router resolve another route than the one checked here.
  if (p.split('/').some(s => s === '..' || s === '.')) return 'super'
  if (PUBLIC.some(prefix => matches(p, prefix))) return 'public'
  if (USER.some(prefix => matches(p, prefix))) return 'user'
  if (SALES.some(prefix => matches(p, prefix))) return 'sales'
  if (PURCHASING.some(prefix => matches(p, prefix))) return 'purchasing'
  return 'super'
}
