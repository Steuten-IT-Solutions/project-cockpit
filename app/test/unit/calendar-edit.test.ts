import { describe, expect, it } from 'vitest'
import { EventInputError, parseEventInput, toGraph, windowsZone } from '../../server/lib/calendar/edit'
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

describe('who may change an appointment', () => {
  const base = { id: 'x', subject: 'A', start: { dateTime: '2026-12-08T08:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-08T09:00:00', timeZone: 'UTC' } }
  it('allows own appointments only, not blockers or invitations', () => {
    expect(toDetail({ ...base, isOrganizer: true, type: 'occurrence' }, new Map())).toMatchObject({ editable: true, occurrence: true })
    expect(toDetail({ ...base, isOrganizer: false }, new Map()).editable).toBe(false)
    expect(toDetail({ ...base, isOrganizer: true }, new Map([['x', 'Privat']])).editable).toBe(false)
  })
})
