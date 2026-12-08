import { type AppointmentKind, parseKind } from '#shared/lib/calendar'
import { localToUtc } from './ics'
import { FEED_EXCLUDED } from './view'

// "Mein Kalender": creating and changing appointments in the user's own Microsoft 365 calendar.
// This file turns the form into what Graph expects and checks it; the routes make sure only the
// user's own mailbox is written and that blockers and other people's invitations stay untouched.

/** "Anzeigen als" choices in the form, as Graph names them. */
export const SHOW_AS = ['busy', 'tentative', 'free', 'oof', 'workingElsewhere'] as const
export type ShowAs = typeof SHOW_AS[number]

/** The appointment form. Dates 'YYYY-MM-DD', times 'HH:MM' in the cockpit's zone; for all-day appointments the end date is the last day. */
export interface EventInput {
  title: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  location: string
  /** null: leave the appointment's text as it is (editing without touching it keeps formatting and Teams details). */
  notes: string | null
  showAs: ShowAs
  /** E-mail addresses to invite; null: leave the attendees as they are. Microsoft sends the invitations. */
  attendees: string[] | null
  /** Make it a Teams meeting (only when creating). */
  teams: boolean
  /** Repetition (only when creating); null for a single appointment. */
  repeat: Repeat | null
  /** Leave it out of the calendar address (for an appointment of a series: the whole series); null: leave as it is. */
  feedExcluded: boolean | null
  /** "Art" (Teams, Telefon, Vor Ort, Sonstiges), null for none; undefined: leave as it is. */
  kind?: AppointmentKind | null
}

export const REPEAT_TYPES = ['daily', 'weekly', 'monthly', 'yearly'] as const
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export type Weekday = typeof WEEKDAYS[number]

export interface Repeat {
  type: typeof REPEAT_TYPES[number]
  /** Every n days/weeks/months/years. */
  interval: number
  /** Weekly only: on these days (at least one). */
  days: Weekday[]
  /** Last date ('YYYY-MM-DD'), or null. */
  until: string | null
  /** Number of appointments, or null. Neither until nor count: no end. */
  count: number | null
}

/** A form value that cannot be saved; the message is shown as it is. */
export class EventInputError extends Error {}

const MAX_TITLE = 255
const MAX_LOCATION = 255
const MAX_NOTES = 20_000
/** Longer appointments are most likely a typo in the year. */
const MAX_DAYS = 366
const MAX_ATTENDEES = 50
const MAX_OCCURRENCES = 999
/** A plain check: something@domain.tld, no spaces or angle brackets. Microsoft checks the rest. */
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function validDate(value: string): boolean {
  return DATE.test(value) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10)

/** Checks the form; throws EventInputError with a German message. */
export function parseEventInput(body: Record<string, unknown>): EventInput {
  const str = (key: string) => (typeof body[key] === 'string' ? body[key] : '').trim()
  const title = str('title')
  if (title === '') throw new EventInputError('Bitte gib dem Termin einen Titel.')
  if (title.length > MAX_TITLE) throw new EventInputError(`Der Titel darf höchstens ${MAX_TITLE} Zeichen lang sein.`)
  const location = str('location')
  if (location.length > MAX_LOCATION) throw new EventInputError(`Der Ort darf höchstens ${MAX_LOCATION} Zeichen lang sein.`)
  const notes = typeof body.notes === 'string' ? body.notes.replace(/\r\n?/g, '\n').trim() : null
  if (notes !== null && notes.length > MAX_NOTES) throw new EventInputError(`Die Notiz darf höchstens ${MAX_NOTES} Zeichen lang sein.`)
  const showAs = (SHOW_AS as readonly string[]).includes(str('showAs')) ? str('showAs') as ShowAs : 'busy'
  const allDay = body.allDay === true
  const startDate = str('startDate')
  const endDate = str('endDate') || startDate
  if (!validDate(startDate) || !validDate(endDate)) throw new EventInputError('Bitte gib gültige Daten ein.')
  const startTime = allDay ? '00:00' : str('startTime')
  const endTime = allDay ? '00:00' : str('endTime')
  if (!TIME.test(startTime) || !TIME.test(endTime)) throw new EventInputError('Bitte gib gültige Uhrzeiten ein (HH:MM).')
  if (allDay ? endDate < startDate : `${endDate} ${endTime}` <= `${startDate} ${startTime}`) {
    throw new EventInputError('Das Ende muss nach dem Beginn liegen.')
  }
  if ((Date.parse(`${endDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86400_000 > MAX_DAYS) {
    throw new EventInputError('Ein Termin darf höchstens ein Jahr dauern.')
  }
  const kind = parseKind(body.kind)
  if (kind === false) throw new EventInputError('Unbekannte Art des Termins.')
  return { title, allDay, startDate, startTime, endDate, endTime, location, notes, showAs, attendees: parseAttendees(body.attendees), teams: body.teams === true, repeat: parseRepeat(body, startDate),
    feedExcluded: typeof body.feedExcluded === 'boolean' ? body.feedExcluded : null, kind }
}

/** Addresses separated by commas, semicolons, spaces or lines; null when not sent. */
export function parseAttendees(value: unknown): string[] | null {
  if (typeof value !== 'string') return null
  const list = [...new Map(value.split(/[\s,;]+/).filter(a => a !== '').map(a => [a.toLowerCase(), a])).values()]
  const wrong = list.filter(a => !EMAIL.test(a) || a.length > 254)
  if (wrong.length > 0) throw new EventInputError(`Keine gültige E-Mail-Adresse: ${wrong.slice(0, 3).join(', ')}`)
  if (list.length > MAX_ATTENDEES) throw new EventInputError(`Höchstens ${MAX_ATTENDEES} Teilnehmer.`)
  return list
}

function parseRepeat(body: Record<string, unknown>, startDate: string): Repeat | null {
  const type = typeof body.repeat === 'string' ? body.repeat : ''
  if (type === '' || type === 'none') return null
  if (!(REPEAT_TYPES as readonly string[]).includes(type)) throw new EventInputError('Unbekannte Wiederholung.')
  const interval = Number(body.repeatInterval ?? 1)
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) throw new EventInputError('„Alle … “ muss eine Zahl von 1 bis 99 sein.')
  let days: Weekday[] = []
  if (type === 'weekly') {
    days = Array.isArray(body.repeatDays) ? WEEKDAYS.filter(d => (body.repeatDays as unknown[]).includes(d)) : []
    if (days.length === 0) throw new EventInputError('Bitte wähle mindestens einen Wochentag.')
  }
  let until: string | null = null
  let count: number | null = null
  if (body.repeatEnd === 'date') {
    until = typeof body.repeatUntil === 'string' ? body.repeatUntil : ''
    if (!validDate(until)) throw new EventInputError('Bitte gib ein gültiges Enddatum der Serie ein.')
    if (until < startDate) throw new EventInputError('Die Serie muss nach dem ersten Termin enden.')
  }
  else if (body.repeatEnd === 'count') {
    count = Number(body.repeatCount)
    if (!Number.isInteger(count) || count < 1 || count > MAX_OCCURRENCES) throw new EventInputError(`Die Anzahl muss zwischen 1 und ${MAX_OCCURRENCES} liegen.`)
  }
  return { type: type as Repeat['type'], interval, days, until, count }
}

/** Graph's patternedRecurrence for a series starting on startDate. */
export function recurrence(repeat: Repeat, startDate: string, zone: string): Record<string, unknown> {
  const [, month, day] = startDate.split('-').map(Number) as [number, number, number]
  const pattern: Record<string, unknown> = { interval: repeat.interval }
  if (repeat.type === 'daily') pattern.type = 'daily'
  if (repeat.type === 'weekly') Object.assign(pattern, { type: 'weekly', daysOfWeek: repeat.days, firstDayOfWeek: 'monday' })
  if (repeat.type === 'monthly') Object.assign(pattern, { type: 'absoluteMonthly', dayOfMonth: day })
  if (repeat.type === 'yearly') Object.assign(pattern, { type: 'absoluteYearly', dayOfMonth: day, month })
  const range: Record<string, unknown> = repeat.until !== null
    ? { type: 'endDate', startDate, endDate: repeat.until }
    : repeat.count !== null ? { type: 'numbered', startDate, numberOfOccurrences: repeat.count } : { type: 'noEnd', startDate }
  const windows = windowsZone(zone)
  if (windows !== null) range.recurrenceTimeZone = windows
  return { pattern, range }
}

/**
 * Windows name of a time zone. Graph accepts them everywhere, while IANA names like
 * Europe/Berlin are not supported by every create/update method (Microsoft's documentation of
 * dateTimeTimeZone). Null for zones not listed here; times are then sent in UTC.
 */
export function windowsZone(zone: string): string | null {
  const zones: Record<string, string> = {
    'Europe/Berlin': 'W. Europe Standard Time',
    'Europe/Amsterdam': 'W. Europe Standard Time',
    'Europe/Vienna': 'W. Europe Standard Time',
    'Europe/Zurich': 'W. Europe Standard Time',
    'Europe/Rome': 'W. Europe Standard Time',
    'Europe/Luxembourg': 'W. Europe Standard Time',
    'Europe/Brussels': 'Romance Standard Time',
    'Europe/Paris': 'Romance Standard Time',
    'Europe/London': 'GMT Standard Time',
    'UTC': 'UTC',
    'Etc/UTC': 'UTC',
  }
  return zones[zone] ?? null
}

/**
 * The Graph fields for the form. All-day appointments are midnight to midnight in the mailbox's
 * zone (in UTC they would appear shifted for anyone in another zone).
 */
export function toGraph(input: EventInput, zone: string): Record<string, unknown> {
  // Repetition and Teams only when creating (see createFields); a change keeps the series and the meeting as they are.
  const windows = windowsZone(zone)
  const at = (date: string, time: string) => {
    if (windows !== null) return { dateTime: `${date}T${time}:00`, timeZone: windows }
    const [y, m, d] = date.split('-').map(Number) as [number, number, number]
    const [h, min] = time.split(':').map(Number) as [number, number]
    return { dateTime: new Date(localToUtc(y, m, d, h, min, 0, zone)).toISOString().slice(0, 19), timeZone: 'UTC' }
  }
  const allDayZone = windows ?? zone
  const fields: Record<string, unknown> = {
    subject: input.title,
    isAllDay: input.allDay,
    start: input.allDay ? { dateTime: `${input.startDate}T00:00:00`, timeZone: allDayZone } : at(input.startDate, input.startTime),
    // Graph's end of an all-day appointment is midnight after its last day.
    end: input.allDay ? { dateTime: `${nextDay(input.endDate)}T00:00:00`, timeZone: allDayZone } : at(input.endDate, input.endTime),
    location: { displayName: input.location },
    showAs: input.showAs,
  }
  if (input.notes !== null) fields.body = { contentType: 'text', content: input.notes }
  if (input.attendees !== null) fields.attendees = input.attendees.map(address => ({ emailAddress: { address }, type: 'required' }))
  return fields
}

/** The Graph fields for a new appointment: the form plus repetition and Teams. */
export function createFields(input: EventInput, zone: string): Record<string, unknown> {
  const fields = toGraph(input, zone)
  if (input.repeat !== null) fields.recurrence = recurrence(input.repeat, input.startDate, zone)
  if (input.teams) Object.assign(fields, { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' })
  const categories = [...(input.kind ? [input.kind] : []), ...(input.feedExcluded === true ? [FEED_EXCLUDED] : [])]
  if (categories.length > 0) fields.categories = categories
  return fields
}

/** The appointment's categories with FEED_EXCLUDED added or taken away; the user's other categories stay. */
export function withFeedExcluded(categories: string[], excluded: boolean): string[] {
  const others = categories.filter(c => c !== FEED_EXCLUDED)
  return excluded ? [...others, FEED_EXCLUDED] : others
}
