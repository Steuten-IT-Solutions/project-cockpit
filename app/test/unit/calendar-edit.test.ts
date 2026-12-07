import { describe, expect, it } from 'vitest'
import { createFields, EventInputError, parseAttendees, parseEventInput, toGraph, windowsZone, withFeedExcluded } from '../../server/lib/calendar/edit'
import { toDetail } from '../../server/lib/calendar/view'

const ZONE = 'Europe/Berlin'
const form = (over: Record<string, unknown> = {}) => ({ title: ' Zahnarzt ', allDay: false, startDate: '2026-12-08', startTime: '09:00', endDate: '2026-12-08', endTime: '10:30', location: 'Praxis', notes: 'Karte\r\nmitnehmen', showAs: 'busy', ...over })

describe('appointment form', () => {
  it('reads a timed appointment and sends it in the Windows zone', () => {
    const input = parseEventInput(form())
    expect(input).toMatchObject({ title: 'Zahnarzt', notes: 'Karte\nmitnehmen', showAs: 'busy' })
    expect(toGraph(input, ZONE)).toEqual({
      subject: 'Zahnarzt',
      isAllDay: false,
      start: { dateTime: '2026-12-08T09:00:00', timeZone: 'W. Europe Standard Time' },
      end: { dateTime: '2026-12-08T10:30:00', timeZone: 'W. Europe Standard Time' },
      location: { displayName: 'Praxis' },
      showAs: 'busy',
      body: { contentType: 'text', content: 'Karte\nmitnehmen' },
    })
  })

  it('makes all-day appointments midnight to midnight after the last day', () => {
    const fields = toGraph(parseEventInput(form({ allDay: true, startTime: '', endTime: '', endDate: '2026-12-09' })), ZONE)
    expect([fields.start, fields.end]).toEqual([
      { dateTime: '2026-12-08T00:00:00', timeZone: 'W. Europe Standard Time' },
      { dateTime: '2026-12-10T00:00:00', timeZone: 'W. Europe Standard Time' },
    ])
  })

  it('sends UTC for zones without a known Windows name, and leaves the text alone when not sent', () => {
    expect(windowsZone('Asia/Kathmandu')).toBeNull()
    const fields = toGraph(parseEventInput(form({ notes: undefined })), 'America/New_York')
    expect(fields.start).toEqual({ dateTime: '2026-12-08T14:00:00', timeZone: 'UTC' })
    expect(fields).not.toHaveProperty('body')
  })

  it('refuses what cannot be saved, in German', () => {
    expect(() => parseEventInput(form({ title: '  ' }))).toThrow('Titel')
    expect(() => parseEventInput(form({ endTime: '09:00' }))).toThrow('Das Ende muss nach dem Beginn liegen.')
    expect(() => parseEventInput(form({ startDate: '2026-02-30' }))).toThrow(EventInputError)
    expect(() => parseEventInput(form({ startTime: '25:00' }))).toThrow(EventInputError)
    expect(() => parseEventInput(form({ endDate: '2028-01-01' }))).toThrow('höchstens ein Jahr')
    expect(parseEventInput(form({ showAs: 'evil' })).showAs).toBe('busy')
  })
})

describe('attendees, Teams and series', () => {
  it('reads attendees, drops doubles and refuses wrong addresses', () => {
    expect(parseAttendees('anna@x.de, Bob@y.com;bob@y.com\nc@z.org')).toEqual(['anna@x.de', 'bob@y.com', 'c@z.org'])
    expect(parseAttendees(undefined)).toBeNull()
    expect(parseAttendees('')).toEqual([])
    expect(() => parseAttendees('anna@x.de, kaputt')).toThrow('Keine gültige E-Mail-Adresse: kaputt')
  })

  it('invites, makes a Teams meeting and sends the series only when creating', () => {
    const input = parseEventInput(form({ attendees: 'anna@x.de', teams: true, repeat: 'weekly', repeatDays: ['tuesday', 'thursday', 'nonsense'], repeatEnd: 'count', repeatCount: 6 }))
    const fields = createFields(input, ZONE)
    expect(fields).toMatchObject({
      attendees: [{ emailAddress: { address: 'anna@x.de' }, type: 'required' }],
      isOnlineMeeting: true,
      onlineMeetingProvider: 'teamsForBusiness',
      recurrence: {
        pattern: { type: 'weekly', interval: 1, daysOfWeek: ['tuesday', 'thursday'], firstDayOfWeek: 'monday' },
        range: { type: 'numbered', startDate: '2026-12-08', numberOfOccurrences: 6, recurrenceTimeZone: 'W. Europe Standard Time' },
      },
    })
    // A change keeps series and meeting as they are.
    expect(toGraph(input, ZONE)).not.toHaveProperty('recurrence')
    expect(toGraph(input, ZONE)).not.toHaveProperty('isOnlineMeeting')
  })

  it('builds monthly and yearly series on the start day, with or without end', () => {
    const monthly = createFields(parseEventInput(form({ repeat: 'monthly', repeatInterval: 2, repeatEnd: 'date', repeatUntil: '2027-06-30' })), ZONE)
    expect(monthly.recurrence).toMatchObject({ pattern: { type: 'absoluteMonthly', interval: 2, dayOfMonth: 8 }, range: { type: 'endDate', endDate: '2027-06-30' } })
    const yearly = createFields(parseEventInput(form({ repeat: 'yearly' })), ZONE)
    expect(yearly.recurrence).toMatchObject({ pattern: { type: 'absoluteYearly', dayOfMonth: 8, month: 12 }, range: { type: 'noEnd' } })
    expect(createFields(parseEventInput(form()), ZONE)).not.toHaveProperty('recurrence')
  })

  it('refuses series that cannot be saved', () => {
    expect(() => parseEventInput(form({ repeat: 'weekly', repeatDays: [] }))).toThrow('mindestens einen Wochentag')
    expect(() => parseEventInput(form({ repeat: 'daily', repeatInterval: 0 }))).toThrow(EventInputError)
    expect(() => parseEventInput(form({ repeat: 'daily', repeatEnd: 'date', repeatUntil: '2026-12-01' }))).toThrow('nach dem ersten Termin')
    expect(() => parseEventInput(form({ repeat: 'daily', repeatEnd: 'count', repeatCount: 5000 }))).toThrow(EventInputError)
    expect(() => parseEventInput(form({ repeat: 'hourly' }))).toThrow('Unbekannte Wiederholung')
  })
})

describe('who may change an appointment', () => {
  const base = { id: 'x', subject: 'A', start: { dateTime: '2026-12-08T08:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-08T09:00:00', timeZone: 'UTC' } }
  it('allows own appointments only, not blockers or invitations', () => {
    expect(toDetail({ ...base, isOrganizer: true, type: 'occurrence', seriesMasterId: 'm' }, new Map())).toMatchObject({ editable: true, occurrence: true, seriesId: 'm' })
    expect(toDetail({ ...base, type: 'singleInstance', seriesMasterId: 'm' }, new Map()).seriesId).toBeNull()
    expect(toDetail({ ...base, isOrganizer: false }, new Map()).editable).toBe(false)
    // The card shows „Nicht im Kalender-Link“ by the category, whatever other categories it has.
    expect(toDetail({ ...base, categories: ['Rot', 'Nicht im Kalender-Link'] }, new Map()).feedExcluded).toBe(true)
    expect(toDetail({ ...base, categories: ['Rot'] }, new Map()).feedExcluded).toBe(false)
    expect(toDetail(base, new Map()).feedExcluded).toBe(false)
    expect(toDetail({ ...base, isOrganizer: true }, new Map([['x', 'Privat']])).editable).toBe(false)
  })

  it('keeps an appointment out of the calendar address by its category, leaving other categories alone', () => {
    expect(parseEventInput(form()).feedExcluded).toBeNull()
    const input = parseEventInput(form({ feedExcluded: true }))
    expect(createFields(input, ZONE).categories).toEqual(['Nicht im Kalender-Link'])
    // A change only touches the category through withFeedExcluded (the other categories stay).
    expect(toGraph(input, ZONE)).not.toHaveProperty('categories')
    expect(createFields(parseEventInput(form({ feedExcluded: false })), ZONE)).not.toHaveProperty('categories')
    expect(withFeedExcluded(['Rot'], true)).toEqual(['Rot', 'Nicht im Kalender-Link'])
    expect(withFeedExcluded(['Nicht im Kalender-Link', 'Rot'], true)).toEqual(['Rot', 'Nicht im Kalender-Link'])
    expect(withFeedExcluded(['Rot', 'Nicht im Kalender-Link'], false)).toEqual(['Rot'])
  })
})
