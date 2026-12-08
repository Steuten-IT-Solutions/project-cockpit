import { createHash } from 'node:crypto'
import type { GraphClient } from '../graph/client'
import { MARKER } from './sync'
import { withFeedExcluded } from './edit'
import { bodyText, FEED_EXCLUDED, type GraphEventDetail } from './view'

// "Mein Kalender" → Kalender-Link: the user's own Microsoft 365 calendar as an iCalendar file
// (RFC 5545) under a secret address, to subscribe to in another calendar (e.g. the private
// Google calendar). The sync's blockers are left out (by the cockpit's list and by their marker): they stand for appointments of the other
// calendars, which would otherwise show up twice there. Cancelled appointments are left out too,
// and so are the ones the user marked with the category „Nicht im Kalender-Link“ (FEED_EXCLUDED).

/** How far back and ahead the file reaches. */
export const FEED_DAYS_BACK = 30
export const FEED_DAYS_AHEAD = 365
const PAGE_LIMIT = 20
const MAX_DESCRIPTION = 4_000

/** A feed address token: 32 random bytes, base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

type FeedGraphEvent = GraphEventDetail & { sensitivity?: string | null, singleValueExtendedProperties?: { id: string, value: string }[] | null }

/** The appointments of a mailbox between two UTC times ('YYYY-MM-DDTHH:MM:SSZ'), text as plain text, times in UTC. */
export async function readFeed(client: GraphClient, mailbox: string, from: string, to: string): Promise<FeedGraphEvent[]> {
  const events: FeedGraphEvent[] = []
  const select = 'id,subject,start,end,isAllDay,isCancelled,showAs,location,body,sensitivity,categories'
  // The marker the sync writes into each blocker comes along, so blockers are recognised even
  // without the cockpit's own list of them: it forgets blockers that are over, but they stay in
  // Outlook, and the file reaches 30 days back.
  const expand = `singleValueExtendedProperties($filter=id eq '${MARKER}')`
  let path: string | null = `/users/${encodeURIComponent(mailbox)}/calendarView?startDateTime=${from}&endDateTime=${to}&$select=${select}&$expand=${encodeURIComponent(expand)}&$top=200`
  for (let page = 0; path !== null && page < PAGE_LIMIT; page++) {
    const data: { 'value': FeedGraphEvent[], '@odata.nextLink'?: string } = await client.json('GET', path, undefined,
      { Prefer: 'outlook.body-content-type="text", outlook.timezone="UTC"' })
    events.push(...data.value)
    const next = data['@odata.nextLink']
    path = next === undefined ? null : next.slice(next.indexOf('/v1.0/') + 5)
  }
  return events
}

/** Text value escaped for iCalendar (backslash, semicolon, comma, line breaks). */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n')
}

/** Folds a content line at 75 octets without splitting a UTF-8 character (RFC 5545, 3.1). */
export function fold(line: string): string {
  const parts: string[] = []
  let current = ''
  let size = 0
  for (const char of line) {
    const bytes = Buffer.byteLength(char)
    // The first line may hold 75 octets, continuation lines 74 after their leading space.
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current)
      current = ''
      size = 0
    }
    current += char
    size += bytes
  }
  parts.push(current)
  return parts.join('\r\n ')
}

/** Graph's UTC time "2026-12-08T08:00:00.0000000" as "20261208T080000Z". */
const utcStamp = (value: string) => `${value.slice(0, 19).replace(/[-:]/g, '')}Z`
const dateStamp = (value: string) => value.slice(0, 10).replace(/-/g, '')

/**
 * The calendar file. Event ids of Graph stay the same for an appointment (and each occurrence of
 * a series), so the UID is derived from them and a subscribing calendar updates instead of duplicating.
 * @param blockers event ids of the sync's blockers (left out)
 */
export function toIcs(events: FeedGraphEvent[], blockers: Set<string>, name: string, now: number): string {
  const stamp = `${new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Steuten IT Solutions//Cockpit//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']
  for (const e of events) {
    if (e.isCancelled === true || blockers.has(e.id) || (e.singleValueExtendedProperties ?? []).length > 0) continue
    if ((e.categories ?? []).includes(FEED_EXCLUDED)) continue
    const uid = `${createHash('sha256').update(e.id).digest('hex').slice(0, 32)}@cockpit.steuten-it-solutions.de`
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`)
    if (e.isAllDay === true) lines.push(`DTSTART;VALUE=DATE:${dateStamp(e.start.dateTime)}`, `DTEND;VALUE=DATE:${dateStamp(e.end.dateTime)}`)
    else lines.push(`DTSTART:${utcStamp(e.start.dateTime)}`, `DTEND:${utcStamp(e.end.dateTime)}`)
    lines.push(`SUMMARY:${escapeText(e.subject?.trim() || '(ohne Titel)')}`)
    const location = e.location?.displayName?.trim()
    if (location) lines.push(`LOCATION:${escapeText(location)}`)
    const notes = bodyText(e.body)
    if (notes !== null) lines.push(`DESCRIPTION:${escapeText(notes.length > MAX_DESCRIPTION ? `${notes.slice(0, MAX_DESCRIPTION - 1)}…` : notes)}`)
    // "Frei" and "Woanders tätig" do not block in the other calendar either.
    if (e.showAs === 'free' || e.showAs === 'workingElsewhere') lines.push('TRANSP:TRANSPARENT')
    if (e.showAs === 'tentative') lines.push('STATUS:TENTATIVE')
    if (e.sensitivity === 'private' || e.sensitivity === 'confidential') lines.push('CLASS:PRIVATE')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}

/**
 * Changes the categories of an appointment, for a series on the series itself: its appointments
 * take the categories from it. Changed appointments of the series (exceptions, e.g. the one just
 * edited) keep their own categories in Outlook, so they are changed one by one, as far ahead as
 * the calendar address reaches. `change` gets the current categories and returns the new ones;
 * an appointment whose categories stay the same is not written.
 */
export async function changeCategories(client: GraphClient, mailbox: string, id: string, isSeries: boolean, change: (categories: string[]) => string[], now: number = Date.now()): Promise<void> {
  const events = `/users/${encodeURIComponent(mailbox)}/events`
  const set = async (eventId: string, categories: string[] | null | undefined) => {
    const before = categories ?? []
    const after = change(before)
    if (after.length === before.length && after.every((c, i) => c === before[i])) return
    await client.call('PATCH', `${events}/${encodeURIComponent(eventId)}`, { json: { categories: after } })
  }
  const current = await client.json<{ categories?: string[] | null }>('GET', `${events}/${encodeURIComponent(id)}?$select=categories`)
  await set(id, current.categories)
  if (!isSeries) return
  const from = new Date(now - FEED_DAYS_BACK * 86400_000).toISOString().slice(0, 19)
  const to = new Date(now + FEED_DAYS_AHEAD * 86400_000).toISOString().slice(0, 19)
  let path: string | null = `${events}/${encodeURIComponent(id)}/instances?startDateTime=${from}Z&endDateTime=${to}Z&$select=id,type,categories&$top=200`
  for (let page = 0; path !== null && page < 10; page++) {
    const data: { 'value': { id: string, type?: string, categories?: string[] | null }[], '@odata.nextLink'?: string } = await client.json('GET', path)
    for (const e of data.value) if (e.type === 'exception') await set(e.id, e.categories)
    const next = data['@odata.nextLink']
    path = next === undefined ? null : next.slice(next.indexOf('/v1.0/') + 5)
  }
}

/** Sets or takes away "Nicht im Kalender-Link" (the category FEED_EXCLUDED); see changeCategories. */
export async function setFeedExcluded(client: GraphClient, mailbox: string, id: string, isSeries: boolean, excluded: boolean, now: number = Date.now()): Promise<void> {
  await changeCategories(client, mailbox, id, isSeries, categories => withFeedExcluded(categories, excluded), now)
}
