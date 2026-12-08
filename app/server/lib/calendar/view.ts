import type { CalendarCustomer, CalendarDay, CalendarEvent, CalendarEventDetail } from '#shared/types/calendar'
import { kindOf } from '#shared/lib/calendar'
import { customerOf } from './customers'
import { type GraphClient, GraphError } from '../graph/client'
import { localToUtc } from './ics'

// "Mein Kalender" → Ansicht: reads the appointments of the user's own Microsoft 365 calendar for
// a period through Graph (calendarView, which expands repeating appointments). The app may
// only read the calendars allowed in Exchange (RBAC scope "Cockpit Kalender"), and the route
// only ever asks for the logged-in user's own address.

/** Longest period one request may ask for (a month view with the days around it). */
export const MAX_DAYS = 42
const PAGE_LIMIT = 20

/** An appointment as Graph returns it (only the fields asked for with $select). */
export interface GraphEvent {
  id: string
  subject?: string | null
  start: { dateTime: string, timeZone: string }
  end: { dateTime: string, timeZone: string }
  isAllDay?: boolean
  isCancelled?: boolean
  showAs?: string | null
  location?: { displayName?: string | null } | null
  webLink?: string | null
  categories?: string[] | null
  /** For an appointment of a series: the id of the series itself. */
  seriesMasterId?: string | null
}

/** One appointment with the fields of the card. */
export interface GraphEventDetail extends GraphEvent {
  body?: { contentType?: string, content?: string | null } | null
  organizer?: { emailAddress?: { name?: string | null, address?: string | null } } | null
  attendees?: { emailAddress?: { name?: string | null, address?: string | null }, status?: { response?: string | null } | null }[] | null
  onlineMeeting?: { joinUrl?: string | null } | null
  isOrganizer?: boolean
  /** singleInstance, occurrence (of a series), exception (changed occurrence) or seriesMaster. */
  type?: string | null
}

/**
 * Outlook category that keeps an appointment out of the calendar address (feed), e.g. a
 * "not bookable" series that should block Bookings but not show up in the private calendar.
 * A category, because a series passes it on to all its appointments and it can also be set in Outlook.
 */
export const FEED_EXCLUDED = 'Nicht im Kalender-Link'

/** Longest text shown on the card. */
const MAX_NOTES = 20_000
const MAX_ATTENDEES = 100

/** Graph's time without zone ("2026-12-08T08:00:00.0000000", asked for in UTC) as 'YYYY-MM-DD HH:MM:SS'. */
function sqlTime(value: string): string {
  return value.slice(0, 19).replace('T', ' ')
}

/**
 * The appointments for the page, sorted by start. Cancelled ones are left out. Blockers the
 * cockpit made itself are marked with the name of the calendar they stand for.
 * @param blockers event id → name of the calendar the blocker stands for
 * @param customers appointment or series id → linked customer (server/lib/calendar/customers.ts)
 */
export function toEvents(list: GraphEvent[], blockers: Map<string, string>, customers: Map<string, CalendarCustomer> = new Map()): CalendarEvent[] {
  return list
    .filter(e => e.isCancelled !== true)
    .map(e => toEvent(e, blockers, customers))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
}

function toEvent(e: GraphEvent, blockers: Map<string, string>, customers: Map<string, CalendarCustomer>): CalendarEvent {
  return {
    id: e.id,
    title: e.subject?.trim() || '(ohne Titel)',
    start: sqlTime(e.start.dateTime),
    end: sqlTime(e.end.dateTime),
    allDay: e.isAllDay === true,
    showAs: e.showAs ?? 'busy',
    location: e.location?.displayName?.trim() || null,
    // Only links to Outlook on the web are passed on, nothing else Graph might put there.
    link: typeof e.webLink === 'string' && e.webLink.startsWith('https://outlook.office365.com/') ? e.webLink : null,
    blockerOf: blockers.get(e.id) ?? null,
    // Blockers stand for appointments elsewhere; they never belong to a customer.
    customer: blockers.has(e.id) ? null : customerOf(customers, e.id, e.seriesMasterId),
    kind: kindOf(e.categories),
  }
}

/** Plain text of an appointment's body. Graph is asked for text; HTML (should it still come) is reduced to its text. */
export function bodyText(body: GraphEventDetail['body']): string | null {
  let text = body?.content ?? ''
  if (body?.contentType?.toLowerCase() === 'html') {
    text = text.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>|<\/(p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  }
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (text === '') return null
  return text.length > MAX_NOTES ? `${text.slice(0, MAX_NOTES - 1)}…` : text
}

/** Only real https addresses of Microsoft's meeting services are offered as "join" button. */
function joinUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return url.protocol === 'https:' && (host === 'teams.microsoft.com' || host === 'teams.live.com' || host.endsWith('.teams.microsoft.com')) ? url.toString() : null
  }
  catch {
    return null
  }
}

const RESPONSES: Record<string, string> = { accepted: 'zugesagt', declined: 'abgesagt', tentativelyAccepted: 'mit Vorbehalt', organizer: 'Organisator', none: 'keine Antwort', notResponded: 'keine Antwort' }

/** The appointment for the card. */
export function toDetail(e: GraphEventDetail, blockers: Map<string, string>, blockerSeries: Set<string> = new Set(), customers: Map<string, CalendarCustomer> = new Map()): CalendarEventDetail {
  const person = (p: { name?: string | null, address?: string | null } | undefined) => p?.name?.trim() || p?.address?.trim() || null
  return {
    ...toEvent(e, blockers, customers),
    notes: bodyText(e.body),
    organizer: person(e.organizer?.emailAddress),
    attendees: (e.attendees ?? []).slice(0, MAX_ATTENDEES).flatMap((a) => {
      const name = person(a.emailAddress)
      return name === null ? [] : [{ name, address: a.emailAddress?.address?.trim() || null, response: RESPONSES[a.status?.response ?? 'none'] ?? 'keine Antwort' }]
    }),
    joinUrl: joinUrl(e.onlineMeeting?.joinUrl),
    // Blockers belong to the sync (it would overwrite changes); invitations of others are answered in Outlook.
    editable: e.isOrganizer !== false && !blockers.has(e.id) && e.isCancelled !== true,
    occurrence: e.type === 'occurrence' || e.type === 'exception',
    blockerSeries: blockers.has(e.id) && blockerSeries.has(e.id),
    feedExcluded: (e.categories ?? []).includes(FEED_EXCLUDED),
    seriesId: (e.type === 'occurrence' || e.type === 'exception') && typeof e.seriesMasterId === 'string' ? e.seriesMasterId : null,
  }
}

/** One appointment of a mailbox's calendar, with its text as plain text. Times in UTC. */
export async function readEvent(client: GraphClient, mailbox: string, id: string): Promise<GraphEventDetail> {
  const select = 'id,subject,start,end,isAllDay,isCancelled,showAs,location,webLink,body,organizer,attendees,onlineMeeting,isOrganizer,type,seriesMasterId,categories'
  return await client.json<GraphEventDetail>('GET', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(id)}?$select=${select}`, undefined,
    { Prefer: 'outlook.body-content-type="text", outlook.timezone="UTC"' })
}

/**
 * Reads the calendar of one mailbox between two UTC times ('YYYY-MM-DDTHH:MM:SSZ').
 * Without a "Prefer: outlook.timezone" header Graph answers in UTC.
 */
export async function readCalendar(client: GraphClient, mailbox: string, from: string, to: string): Promise<GraphEvent[]> {
  const events: GraphEvent[] = []
  const select = 'id,subject,start,end,isAllDay,isCancelled,showAs,location,webLink,seriesMasterId,categories'
  let path: string | null = `/users/${encodeURIComponent(mailbox)}/calendarView?startDateTime=${from}&endDateTime=${to}&$select=${select}&$orderby=start/dateTime&$top=200`
  for (let page = 0; path !== null && page < PAGE_LIMIT; page++) {
    const data: { 'value': GraphEvent[], '@odata.nextLink'?: string } = await client.json('GET', path)
    events.push(...data.value)
    const next = data['@odata.nextLink']
    path = next === undefined ? null : next.slice(next.indexOf('/v1.0/') + 5)
  }
  return events
}

/**
 * The appointments behind a list of linked ids (single appointments or series) that touch the
 * period between two UTC times ('YYYY-MM-DDTHH:MM:SSZ'): a single appointment when it overlaps the
 * period, for a series its appointments in the period (Graph's instances). Ids Graph no longer
 * knows (the appointment was deleted in Outlook) come back as `gone`, so their links can go too.
 */
export async function readLinked(client: GraphClient, mailbox: string, ids: string[], from: string, to: string): Promise<{ events: GraphEvent[], gone: string[] }> {
  const select = 'id,subject,start,end,isAllDay,isCancelled,showAs,location,webLink,seriesMasterId,type,categories'
  const base = `/users/${encodeURIComponent(mailbox)}/events`
  const utc = (value: string) => value.slice(0, 19)
  const events: GraphEvent[] = []
  const gone: string[] = []
  for (const id of ids) {
    let event: GraphEvent & { type?: string | null }
    try {
      event = await client.json('GET', `${base}/${encodeURIComponent(id)}?$select=${select}`, undefined, { Prefer: 'outlook.timezone="UTC"' })
    }
    catch (e) {
      if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) {
        gone.push(id)
        continue
      }
      throw e
    }
    if (event.type === 'seriesMaster') {
      // The appointments of the series in the period, changed ones included; at most one page (200).
      const data = await client.json<{ value: GraphEvent[] }>('GET', `${base}/${encodeURIComponent(id)}/instances?startDateTime=${from}&endDateTime=${to}&$select=${select}&$top=200`,
        undefined, { Prefer: 'outlook.timezone="UTC"' })
      events.push(...data.value.filter(e => utc(e.end.dateTime) > utc(from) && utc(e.start.dateTime) < utc(to)))
    }
    else if (utc(event.end.dateTime) > utc(from) && utc(event.start.dateTime) < utc(to)) {
      events.push(event)
    }
  }
  // An appointment can be linked itself and through its series; show it once.
  return { events: [...new Map(events.map(e => [e.id, e])).values()], gone }
}

/** Local date and time of a UTC time in a zone: ['YYYY-MM-DD', 'HH:MM']. */
function local(utc: string, zone: string): [string, string] {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(`${utc.replace(' ', 'T')}Z`)).map(p => [p.type, p.value]))
  return [`${parts.year}-${parts.month}-${parts.day}`, `${parts.hour}:${parts.minute}`]
}

/** The next calendar day of 'YYYY-MM-DD'. */
export function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10)
}

function previousDay(date: string): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10)
}

/** UTC 'YYYY-MM-DDTHH:MM:SSZ' of local midnight of a day, for asking Graph. */
export function midnightUtc(date: string, zone: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(localToUtc(y, m, d, 0, 0, 0, zone)).toISOString().slice(0, 19) + 'Z'
}

/**
 * The days from `first` (local 'YYYY-MM-DD') for `count` days, each with the appointments that
 * touch it. An appointment over several days appears on each of them; all-day appointments
 * count by their date (Graph gives them as midnight to midnight, end exclusive).
 */
export function toDays(events: CalendarEvent[], first: string, count: number, zone: string): CalendarDay[] {
  const days: CalendarDay[] = []
  let date = first
  for (let i = 0; i < count; i++, date = nextDay(date)) days.push({ date, events: [] })
  const byDate = new Map(days.map(d => [d.date, d]))
  for (const event of events) {
    if (event.allDay) {
      // Graph gives all-day appointments in UTC at midnight of the date itself.
      for (let d = event.start.slice(0, 10); d < event.end.slice(0, 10); d = nextDay(d)) {
        byDate.get(d)?.events.push({ ...event, from: null, to: null })
      }
      continue
    }
    const [startDay, startTime] = local(event.start, zone)
    const [endDay, endTime] = local(event.end, zone)
    // Ends exactly at midnight: belongs to the day before only.
    const lastDay = endTime === '00:00' && endDay > startDay ? previousDay(endDay) : endDay
    for (let d = startDay; d <= lastDay; d = nextDay(d)) {
      byDate.get(d)?.events.push({ ...event, from: d === startDay ? startTime : null, to: d === endDay ? endTime : d === lastDay && lastDay !== endDay ? '24:00' : null })
    }
  }
  // All-day and running-over first, then by time.
  for (const day of days) day.events.sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''))
  return days
}
