import { apiArea } from '../lib/access'
import { Session } from '../lib/session'

// Runs before every server route and page render: loads the session and rejects
// state-changing requests without a valid CSRF token or from another origin.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export default defineEventHandler(async (event) => {
  const path = event.path
  // Static build files need no session. /__nuxt_error does: Nuxt renders the error page
  // through it with the visitor's cookies, and the page must still know who is logged in.
  // The receiver of the status subdomain (server/routes/_receiver) has no sessions: the
  // company apps sign their reports instead. Neither has the contact form of the company
  // website (server/routes/_website): it is a public form on another host name.
  // The MCP server (server/routes/mcp.ts, server/routes/mcp/upload.post.ts) and the OAuth endpoints its clients call
  // (server/routes/oauth, server/mcp) have no sessions either: an OAuth token or client
  // credentials prove who calls. The consent page /oauth/authorize is a normal page with a session.
  // The secret calendar address (/api/calendar-feed/<token>.ics) is fetched by other calendars
  // (e.g. Google) without cookies; its token proves whose calendar it is.
  const bare = path.split('?')[0]!
  if (path.startsWith('/_nuxt/') || path === '/favicon.ico' || path === '/_receiver' || path.startsWith('/_receiver/')
    || path.startsWith('/_website/') || bare === '/mcp' || bare === '/mcp/upload' || bare === '/oauth/token' || bare === '/oauth/register'
    || bare.startsWith('/.well-known/') || bare.startsWith('/api/calendar-feed/')) {
    return
  }

  const config = useRuntimeConfig(event)
  const { db } = useCockpit(event)
  // Requests a page sends on its own mark themselves, so they do not count as activity.
  const touch = getRequestHeader(event, 'x-cockpit-poll') === undefined
  event.context.session = await Session.load(db, getCookie(event, sessionCookieName(event)), config.session, touch)

  if (!SAFE_METHODS.has(event.method)) {
    const origin = getRequestHeader(event, 'origin')
    if (origin !== undefined && !sameHost(origin, event)) {
      throw createError({ statusCode: 403, statusMessage: 'Fremde Herkunft' })
    }
    if (!requireSession(event).isValidCsrf(getRequestHeader(event, 'x-csrf-token'))) {
      throw createError({ statusCode: 403, statusMessage: 'Die Sitzung ist abgelaufen. Bitte lade die Seite neu.' })
    }
  }

  // Roles are checked here for every API route, before the route runs, so no route can forget
  // it (server/lib/access.ts lists the area of each route; unlisted routes need super).
  const area = apiArea(path)
  if (area !== null && area !== 'public') {
    if (area === 'user') await requireUser(event)
    else await requireArea(event, area)
  }

  // A page render gets the session state right away (app/plugins/session.ts reads it),
  // so the first page needs no extra request and uses this session's CSRF token.
  if (event.method === 'GET' && !path.startsWith('/api/')) {
    event.context.cockpit = { ...(await sessionState(event)), flash: requireSession(event).takeFlash() ?? null }
  }

  await commitSession(event)
})

/**
 * Compares hosts only: Node sees plain http behind Apache, which keeps the Host
 * header (ProxyPreserveHost On).
 */
function sameHost(origin: string, event: Parameters<typeof getRequestHeader>[0]): boolean {
  const host = getRequestHeader(event, 'host')
  try {
    return host !== undefined && new URL(origin).host === host
  }
  catch {
    return false
  }
}
