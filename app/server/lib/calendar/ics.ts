import { createHash } from 'node:crypto'
import ICAL from 'ical.js'

// Reads an iCalendar file (the "secret iCal address" of a Google calendar, a published Outlook
// calendar) and returns the times in which its owner is busy, within a period. Only the times
// leave this file, never titles, places or people.
//
// The hard part of iCalendar is repetition: a weekly meeting is one VEVENT with a rule (RRULE),
// dates left out (EXDATE) and single occurrences moved or changed (extra VEVENTs with the same
// UID and a RECURRENCE-ID). ical.js expands that; this file only decides what counts as busy
// and turns local times into UTC.

export interface BusyTime {
  /** Stable for the same appointment (and occurrence) across reads, so a blocker can be moved instead of replaced. */
  key: string
  /** Same for all appointments of one series (null for a single appointment), so a whole series can be hidden. */
  series: string | null
  /** Milliseconds since the epoch (UTC). */
  start: number
  end: number
  /** Title of the appointment ('' if it has none; a calendar published as "busy only" gives e.g. "Busy"). */
  title: string
  /** Description of the appointment as plain text ('' if none), cut to MAX_DESCRIPTION characters. */
  description: string
}

/** Longer descriptions are cut (a blocker is a hint, not a copy; protects Microsoft and the database). */
export const MAX_DESCRIPTION = 4_000
const MAX_TITLE = 255

/** More occurrences of one appointment are not followed (a daily one since years is still well below). */
const MAX_ITERATIONS = 20_000
/** A calendar with more busy times than this in the period is cut off (protects Microsoft and the database). */
export const MAX_BUSY = 3_000

/** Thrown when the text is not an iCalendar file at all. */
export class IcsError extends Error {}

/**
 * The busy times that overlap [from, to) (milliseconds), sorted by start.
 * @param zone time zone for all-day appointments and times without a known zone, e.g. Europe/Berlin
 */
export function busyTimes(text: string, from: number, to: number, zone: string): BusyTime[] {
  let calendar: ICAL.Component
  try {
    calendar = new ICAL.Component(ICAL.parse(text))
  }
  catch (e) {
    throw new IcsError('Die Adresse liefert keinen Kalender im iCal-Format.', { cause: e })
  }
  if (calendar.name !== 'vcalendar') throw new IcsError('Die Adresse liefert keinen Kalender im iCal-Format.')

  // Masters first; changed occurrences (RECURRENCE-ID) are attached to their master.
  const masters = new Map<string, ICAL.Event>()
  const changed: ICAL.Component[] = []
  for (const component of calendar.getAllSubcomponents('vevent')) {
    if (component.hasProperty('recurrence-id')) changed.push(component)
    else {
      const event = new ICAL.Event(component)
      const uid = event.uid ?? `no-uid:${masters.size}`
      if (!masters.has(uid)) masters.set(uid, event)
    }
  }
  // A changed occurrence whose master is not in the file (Google does this for single
  // invitations to a series) stands on its own.
  const alone: ICAL.Event[] = []
  for (const component of changed) {
    const master = masters.get(String(component.getFirstPropertyValue('uid') ?? ''))
    if (master !== undefined && master.isRecurring()) master.relateException(component)
    else alone.push(new ICAL.Event(component))
  }

  const found = new Map<string, BusyTime>()
  const add = (uid: string, occurrence: string | null, item: ICAL.Event, startDate: ICAL.Time, endDate: ICAL.Time) => {
    if (!isBusy(item.component)) return
    const start = toMillis(startDate, tzid(item.component, 'dtstart'), zone)
    const end = toMillis(endDate, tzid(item.component, item.component.hasProperty('dtend') ? 'dtend' : 'dtstart'), zone)
    if (!(end > start) || end <= from || start >= to) return
    const key = createHash('sha256').update(occurrence === null ? uid : `${uid}\n${occurrence}`).digest('hex')
    const series = occurrence === null ? null : createHash('sha256').update(`series\n${uid}`).digest('hex')
    if (!found.has(key)) found.set(key, { key, series, start, end, title: clean(item.summary, MAX_TITLE), description: clean(item.description, MAX_DESCRIPTION) })
  }

  for (const [uid, event] of masters) {
    if (found.size >= MAX_BUSY) break
    if (!event.isRecurring()) {
      add(uid, null, event, event.startDate, event.endDate)
      continue
    }
    const iterator = event.iterator()
    const zoneOfStart = tzid(event.component, 'dtstart')
    for (let i = 0; i < MAX_ITERATIONS && found.size < MAX_BUSY; i++) {
      const next = iterator.next()
      if (!next) break
      // The original start decides when to stop; a moved occurrence keeps its original start as id.
      if (toMillis(next, zoneOfStart, zone) >= to) break
      const details = event.getOccurrenceDetails(next)
      add(uid, details.recurrenceId.toString(), details.item, details.startDate, details.endDate)
    }
  }
  for (const event of alone) {
    if (found.size >= MAX_BUSY) break
    add(event.uid ?? 'no-uid', event.recurrenceId?.toString() ?? null, event, event.startDate, event.endDate)
  }
  return [...found.values()].sort((a, b) => a.start - b.start || a.end - b.end)
}

/** A text property, trimmed and cut; line breaks are kept (descriptions have paragraphs). */
function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const result = value.replace(/\r\n?/g, '\n').trim()
  return result.length > max ? `${result.slice(0, max - 1).trimEnd()}…` : result
}

/** Cancelled appointments and ones marked "free"/"available" do not block. */
function isBusy(component: ICAL.Component): boolean {
  const value = (name: string) => String(component.getFirstPropertyValue(name) ?? '').toUpperCase()
  if (value('status') === 'CANCELLED') return false
  if (value('transp') === 'TRANSPARENT') return false
  // Outlook writes its "Anzeigen als" here; "Frei" and "Woanders tätig" leave the time open.
  const outlook = value('x-microsoft-cdo-busystatus')
  return outlook !== 'FREE' && outlook !== 'WORKINGELSEWHERE'
}

function tzid(component: ICAL.Component, property: string): string | null {
  const value = component.getFirstProperty(property)?.getParameter('tzid')
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * An iCalendar time as milliseconds UTC. ical.js knows the zones defined in the file itself
 * (VTIMEZONE, e.g. Outlook's "W. Europe Standard Time"); a zone named but not defined there is
 * looked up as an IANA name, and a time without zone ("floating") or an all-day date is read in
 * the given zone.
 */
export function toMillis(time: ICAL.Time, named: string | null, zone: string): number {
  const tz = time.zone?.tzid
  if (!time.isDate && tz === 'UTC') return Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second)
  if (!time.isDate && tz !== undefined && tz !== 'floating') return time.toUnixTime() * 1000
  const local = named !== null && !time.isDate && isZone(named) ? named : zone
  return localToUtc(time.year, time.month, time.day, time.isDate ? 0 : time.hour, time.isDate ? 0 : time.minute, time.isDate ? 0 : time.second, local)
}

function isZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  }
  catch {
    return false
  }
}

/** How far the zone is ahead of UTC at that moment, in milliseconds. */
function offset(at: number, zone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(at)).map(p => [p.type, Number(p.value)]))
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(at / 1000) * 1000
}

/** A wall-clock time in a zone as milliseconds UTC (second guess for the hours around a DST change). */
export function localToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, zone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second)
  const first = wall - offset(wall, zone)
  return wall - offset(first, zone)
}
