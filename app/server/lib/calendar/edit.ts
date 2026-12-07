import { localToUtc } from './ics'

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
}

/** A form value that cannot be saved; the message is shown as it is. */
export class EventInputError extends Error {}

const MAX_TITLE = 255
const MAX_LOCATION = 255
const MAX_NOTES = 20_000
/** Longer appointments are most likely a typo in the year. */
const MAX_DAYS = 366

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
  return { title, allDay, startDate, startTime, endDate, endTime, location, notes, showAs }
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
  return fields
}
