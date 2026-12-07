import { FEED_DAYS_AHEAD, FEED_DAYS_BACK, readFeed, TOKEN_PATTERN, toIcs } from '../../lib/calendar/feed'

// The secret calendar address of "Mein Kalender": GET /api/calendar-feed/<token>.ics. Other
// calendars (e.g. Google "Per URL") fetch it without a login; the random token (256 bit) is the
// only proof, so an unknown, reset or switched-off token answers 404 like any missing page.
// Answers the user's own Microsoft 365 calendar without the sync's blockers.
export default defineEventHandler(async (event) => {
  const raw = getRouterParam(event, 'token') ?? ''
  const token = raw.endsWith('.ics') ? raw.slice(0, -4) : raw
  const notFound = () => createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (!TOKEN_PATTERN.test(token)) throw notFound()
  const calendar = useCalendar(event)
  const userId = await calendar.feedOwner(token)
  if (userId === null) throw notFound()
  const { mailbox, blockers } = await calendar.viewContext(userId)
  const client = await calendar.client()
  if (mailbox === null || client === null) throw notFound()
  const now = Date.now()
  const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`
  let events
  try {
    events = await readFeed(client, mailbox, iso(now - FEED_DAYS_BACK * 86400_000), iso(now + FEED_DAYS_AHEAD * 86400_000))
  }
  catch (e) {
    // Microsoft not reachable: the subscribing calendar keeps its last copy and tries again later.
    console.error('[cockpit calendar] feed:', (e as Error).message)
    throw createError({ statusCode: 503, statusMessage: 'Service Unavailable' })
  }
  setResponseHeaders(event, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="kalender.ics"',
    'Cache-Control': 'private, max-age=300',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
  })
  return toIcs(events, new Set(blockers.keys()), `Firma (${mailbox})`, now)
})
