import { describe, expect, it } from 'vitest'
import { customerOf, linkId, parseCustomerId } from '../../server/lib/calendar/customers'
import { busyTimes, IcsError, localToUtc, MAX_BUSY } from '../../server/lib/calendar/ics'
import { type Blocker, blockerText, contentHash, normalizeUrl, plan, syncSummary } from '../../server/lib/calendar/sync'
import { bodyText, type GraphEvent, midnightUtc, toDays, toDetail, toEvents } from '../../server/lib/calendar/view'
import { addDays, dayLabel, kindOf, locationLabel, locationLink, mondayOf, parseKind, periodLabel, weekLabel, weekNumber, withKind } from '../../shared/lib/calendar'

const ZONE = 'Europe/Berlin'
const FROM = Date.parse('2026-12-07T00:00:00Z')
const TO = Date.parse('2027-03-01T00:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16)
const calendar = (...parts: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...parts, 'END:VCALENDAR'].join('\r\n')
const event = (...lines: string[]) => ['BEGIN:VEVENT', 'DTSTAMP:20261201T000000Z', ...lines, 'END:VEVENT'].join('\r\n')
const times = (text: string, from = FROM, to = TO) => busyTimes(text, from, to, ZONE).map(b => `${iso(b.start)}/${iso(b.end)}`)

// Outlook names its zones the Windows way and defines them in the file.
const OUTLOOK_ZONE = ['BEGIN:VTIMEZONE', 'TZID:W. Europe Standard Time',
  'BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT',
  'END:VTIMEZONE'].join('\r\n')

describe('busyTimes', () => {
  it('reads single appointments in UTC, in a zone of the file and in a known IANA zone', () => {
    expect(times(calendar(OUTLOOK_ZONE,
      event('UID:utc', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z'),
      event('UID:outlook', 'DTSTART;TZID=W. Europe Standard Time:20261209T090000', 'DTEND;TZID=W. Europe Standard Time:20261209T103000'),
      // Google names IANA zones; without a VTIMEZONE in the file it is looked up by name.
      event('UID:google', 'DTSTART;TZID=America/New_York:20261210T090000', 'DTEND;TZID=America/New_York:20261210T100000'),
      // No zone at all ("floating"): read in the cockpit's zone.
      event('UID:floating', 'DTSTART:20261211T090000', 'DTEND:20261211T100000'),
    ))).toEqual(['2026-12-08T08:00/2026-12-08T09:00', '2026-12-09T08:00/2026-12-09T09:30', '2026-12-10T14:00/2026-12-10T15:00', '2026-12-11T08:00/2026-12-11T09:00'])
  })

  it('expands repeating appointments with left out and moved occurrences', () => {
    const text = calendar(OUTLOOK_ZONE,
      event('UID:weekly', 'DTSTART;TZID=W. Europe Standard Time:20261208T090000', 'DTEND;TZID=W. Europe Standard Time:20261208T100000',
        'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=W. Europe Standard Time:20261215T090000'),
      event('UID:weekly', 'RECURRENCE-ID;TZID=W. Europe Standard Time:20261222T090000',
        'DTSTART;TZID=W. Europe Standard Time:20261222T140000', 'DTEND;TZID=W. Europe Standard Time:20261222T150000'),
    )
    expect(times(text)).toEqual(['2026-12-08T08:00/2026-12-08T09:00', '2026-12-22T13:00/2026-12-22T14:00', '2026-12-29T08:00/2026-12-29T09:00'])
    // The moved occurrence keeps its key, so its blocker is moved instead of replaced.
    const before = busyTimes(calendar(OUTLOOK_ZONE, event('UID:weekly', 'DTSTART;TZID=W. Europe Standard Time:20261208T090000',
      'DTEND;TZID=W. Europe Standard Time:20261208T100000', 'RRULE:FREQ=WEEKLY;COUNT=4')), FROM, TO, ZONE)
    const after = busyTimes(text, FROM, TO, ZONE)
    expect(after[1]!.key).toBe(before[2]!.key)
    expect(new Set(before.map(b => b.key)).size).toBe(4)
  })

  it('follows summer time in repeating appointments', () => {
    expect(times(calendar(event('UID:x', 'DTSTART;TZID=Europe/Berlin:20270322T090000', 'DTEND;TZID=Europe/Berlin:20270322T100000', 'RRULE:FREQ=WEEKLY;COUNT=2')), FROM, Date.parse('2027-04-30T00:00:00Z')))
      .toEqual(['2027-03-22T08:00/2027-03-22T09:00', '2027-03-29T07:00/2027-03-29T08:00'])
  })

  it('leaves out cancelled, free and available appointments', () => {
    expect(times(calendar(
      event('UID:a', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'STATUS:CANCELLED'),
      event('UID:b', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'TRANSP:TRANSPARENT'),
      event('UID:c', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE'),
      event('UID:d', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'X-MICROSOFT-CDO-BUSYSTATUS:TENTATIVE'),
      event('UID:e', 'DTSTART:20261208T080000Z', 'DTEND:20261208T080000Z'),
    ))).toEqual(['2026-12-08T08:00/2026-12-08T09:00'])
  })

  it('blocks all-day appointments for the whole local day', () => {
    expect(times(calendar(event('UID:holiday', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227'))))
      .toEqual(['2026-12-23T23:00/2026-12-26T23:00'])
  })

  it('keeps only what overlaps the period, also from series that started long ago', () => {
    expect(times(calendar(
      event('UID:old', 'DTSTART:20261201T080000Z', 'DTEND:20261201T090000Z'),
      event('UID:running', 'DTSTART:20261206T230000Z', 'DTEND:20261207T010000Z'),
      event('UID:daily', 'DTSTART:20150101T060000Z', 'DTEND:20150101T061500Z', 'RRULE:FREQ=DAILY'),
    ), FROM, Date.parse('2026-12-09T00:00:00Z'))).toEqual(['2026-12-06T23:00/2026-12-07T01:00', '2026-12-07T06:00/2026-12-07T06:15', '2026-12-08T06:00/2026-12-08T06:15'])
  })

  it('cuts off huge calendars', () => {
    const text = calendar(event('UID:x', 'DTSTART:20261207T000000Z', 'DTEND:20261207T000100Z', 'RRULE:FREQ=MINUTELY;INTERVAL=5'))
    expect(busyTimes(text, FROM, TO, ZONE)).toHaveLength(MAX_BUSY)
  })

  it('refuses what is not a calendar', () => {
    expect(() => busyTimes('<html>Anmelden</html>', FROM, TO, ZONE)).toThrow(IcsError)
    expect(() => busyTimes('BEGIN:VCARD\r\nEND:VCARD', FROM, TO, ZONE)).toThrow(IcsError)
  })

  it('takes title and description along, also those of a changed occurrence', () => {
    const text = calendar(
      event('UID:series', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'RRULE:FREQ=DAILY;COUNT=2', 'SUMMARY:Training',
        'DESCRIPTION:Halle 2\\nTrikot mitbringen'),
      event('UID:series', 'RECURRENCE-ID:20261209T080000Z', 'DTSTART:20261209T100000Z', 'DTEND:20261209T110000Z', 'SUMMARY:Training (verlegt)'),
      event('UID:bare', 'DTSTART:20261210T080000Z', 'DTEND:20261210T090000Z'),
    )
    const found = busyTimes(text, FROM, TO, ZONE)
    // Both appointments of the series share a series key; the single one has none.
    expect([found[0]!.series, found[1]!.series === found[0]!.series, found[2]!.series]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), true, null])
    expect(found.map(b => [b.title, b.description])).toEqual([
      ['Training', 'Halle 2\nTrikot mitbringen'],
      ['Training (verlegt)', ''],
      ['', ''],
    ])
  })

  it('converts wall-clock times, also around the change to summer time', () => {
    expect(iso(localToUtc(2026, 12, 24, 0, 0, 0, ZONE))).toBe('2026-12-23T23:00')
    expect(iso(localToUtc(2027, 7, 1, 12, 0, 0, ZONE))).toBe('2027-07-01T10:00')
    expect(iso(localToUtc(2027, 3, 28, 3, 0, 0, ZONE))).toBe('2027-03-28T01:00')
  })
})

describe('plan', () => {
  const NOW = Date.parse('2026-12-07T12:00:00Z')
  const H = 3600_000
  const blocker = (id: number, key: string, start: number, end: number, mailbox = 'me@x', hash: string | null = 'h'): Blocker => ({ id, sourceId: 1, key, series: null, mailbox, eventId: `e${id}`, start, end, hash })
  const want = (key: string, start: number, end: number, hash = 'h') => ({ key, series: null, start, end, title: '', description: '', hash })

  it('creates, moves, removes and forgets', () => {
    const p = plan(
      [want('same', NOW + H, NOW + 2 * H), want('moved', NOW + 5 * H, NOW + 6 * H), want('new', NOW + 9 * H, NOW + 10 * H)],
      [blocker(1, 'same', NOW + H, NOW + 2 * H), blocker(2, 'moved', NOW + 3 * H, NOW + 4 * H), blocker(3, 'gone', NOW + H, NOW + 2 * H), blocker(4, 'over', NOW - 2 * H, NOW - H)],
      'me@x', NOW)
    expect(p.create.map(b => b.key)).toEqual(['new'])
    expect(p.move.map(m => [m.blocker.id, m.busy.start])).toEqual([[2, NOW + 5 * H]])
    expect(p.remove.map(b => b.id)).toEqual([3])
    expect(p.forget.map(b => b.id)).toEqual([4])
  })

  it('makes blockers deleted by hand again', () => {
    const busy = want('a', NOW + H, NOW + 2 * H)
    const p = plan([busy], [blocker(1, 'a', busy.start, busy.end), blocker(2, 'b', busy.start, busy.end)], 'me@x', NOW, new Set(['e2']))
    expect([p.forget.map(b => b.id), p.create.map(b => b.key), p.remove.map(b => b.id)]).toEqual([[1], ['a'], [2]])
  })

  it('moves blockers to a new mailbox and removes all for an empty calendar', () => {
    const busy = want('a', NOW + H, NOW + 2 * H)
    const p = plan([busy], [blocker(1, 'a', busy.start, busy.end, 'old@x')], 'me@x', NOW)
    expect([p.remove.map(b => b.id), p.create.map(b => b.key)]).toEqual([[1], ['a']])
    expect(plan([], [blocker(1, 'a', busy.start, busy.end)], 'me@x', NOW).remove).toHaveLength(1)
  })

  it('updates blockers whose text changed, and those from before the text existed', () => {
    const p = plan([want('a', NOW + H, NOW + 2 * H, 'new'), want('b', NOW + H, NOW + 2 * H)],
      [blocker(1, 'a', NOW + H, NOW + 2 * H), blocker(2, 'b', NOW + H, NOW + 2 * H, 'me@x', null)], 'me@x', NOW)
    expect(p.move.map(m => m.blocker.id)).toEqual([1, 2])
    expect(p.create).toEqual([])
  })
})

describe('blocker text', () => {
  const busy = { key: 'k', series: null, start: 0, end: 1, title: 'Zahnarzt', description: 'Dr. Müller\nKarte mitnehmen' }

  it('carries title and description of the appointment', () => {
    expect(blockerText('Privat', busy)).toEqual({
      subject: 'Blocker: Privat',
      body: 'Termin: Zahnarzt\n\nDr. Müller\nKarte mitnehmen\n\n—\nVom Cockpit eingetragen, weil im Kalender „Privat“ ein Termin steht. Änderungen hier werden beim nächsten Abgleich überschrieben.',
    })
    expect(blockerText('Privat', { ...busy, title: '', description: '' }).body).toMatch(/^Vom Cockpit eingetragen/)
  })

  it('changes its fingerprint with title, description and calendar name only', () => {
    const base = contentHash('Privat', busy)
    expect(contentHash('Privat', { ...busy, start: 5, end: 9 })).toBe(base)
    expect(new Set([base, contentHash('Privat', { ...busy, title: 'Arzt' }), contentHash('Privat', { ...busy, description: '' }), contentHash('Familie', busy)]).size).toBe(4)
  })
})

describe('normalizeUrl', () => {
  it('accepts https and webcal, nothing else', () => {
    expect(normalizeUrl(' webcal://p01-caldav.icloud.com/x.ics ')).toBe('https://p01-caldav.icloud.com/x.ics')
    expect(normalizeUrl('https://calendar.google.com/calendar/ical/a%40gmail.com/private-1/basic.ics')).toBe('https://calendar.google.com/calendar/ical/a%40gmail.com/private-1/basic.ics')
    expect(normalizeUrl('http://example.org/x.ics')).toBeNull()
    expect(normalizeUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeUrl('kein link')).toBeNull()
  })
})

describe('syncSummary', () => {
  it('says what changed', () => {
    expect(syncSummary({ created: 0, moved: 0, removed: 0, failed: [], more: false })).toBe('Kalender: alles aktuell')
    expect(syncSummary({ created: 3, moved: 1, removed: 2, failed: [], more: true })).toBe('Kalender: 3 Blocker neu, 1 verschoben, 2 entfernt, Rest folgt beim nächsten Lauf')
  })
})

describe('appointment card', () => {
  const base: GraphEvent = { id: 'x', subject: 'Abstimmung', start: { dateTime: '2026-12-08T08:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-08T09:00:00.0000000', timeZone: 'UTC' } }

  it('gives text, people and only real meeting links', () => {
    const detail = toDetail({
      ...base,
      body: { contentType: 'text', content: 'Agenda\r\n\r\n\r\n\r\n1. Punkt  \r\n' },
      organizer: { emailAddress: { name: 'Anna', address: 'anna@x' } },
      attendees: [{ emailAddress: { address: 'bob@x' }, status: { response: 'accepted' } }, { emailAddress: {}, status: null }],
      onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' },
    }, new Map([['x', 'Privat']]))
    expect(detail).toMatchObject({ notes: 'Agenda\n\n1. Punkt', organizer: 'Anna', attendees: [{ name: 'bob@x', address: 'bob@x', response: 'zugesagt' }], joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc', blockerOf: 'Privat' })
    expect(toDetail({ ...base, onlineMeeting: { joinUrl: 'https://evil.example/teams.microsoft.com' } }, new Map()).joinUrl).toBeNull()
    expect(toDetail({ ...base, onlineMeeting: { joinUrl: 'javascript:alert(1)' } }, new Map()).joinUrl).toBeNull()
    expect(toDetail(base, new Map())).toMatchObject({ notes: null, organizer: null, attendees: [], joinUrl: null })
  })

  it('reduces HTML to its text should Graph still send it', () => {
    expect(bodyText({ contentType: 'html', content: '<html><style>p{}</style><body><p>Hallo &amp; willkommen</p><p>Zeile&nbsp;2<br>3</p></body></html>' }))
      .toBe('Hallo & willkommen\nZeile 2\n3')
    expect(bodyText({ contentType: 'text', content: '  ' })).toBeNull()
  })

  it('names the time of an appointment', () => {
    expect(periodLabel('2026-12-08 08:00:00', '2026-12-08 09:30:00', false, ZONE)).toBe('Di 08.12., 09:00–10:30')
    expect(periodLabel('2026-12-08 21:00:00', '2026-12-08 23:00:00', false, ZONE)).toBe('Di 08.12., 22:00–24:00')
    expect(periodLabel('2026-12-08 21:00:00', '2026-12-09 01:00:00', false, ZONE)).toBe('Di 08.12. 22:00 – Mi 09.12. 02:00')
    expect(periodLabel('2026-12-08 00:00:00', '2026-12-09 00:00:00', true, ZONE)).toBe('Di 08.12., ganztägig')
    expect(periodLabel('2026-12-08 00:00:00', '2026-12-11 00:00:00', true, ZONE)).toBe('Di 08.12. – Do 10.12., ganztägig')
  })
})

describe('calendar view', () => {
  const g = (id: string, start: string, end: string, more: Partial<GraphEvent> = {}): GraphEvent =>
    ({ id, subject: id, start: { dateTime: `${start}.0000000`, timeZone: 'UTC' }, end: { dateTime: `${end}.0000000`, timeZone: 'UTC' }, ...more })

  it('maps Graph events, leaves out cancelled ones and marks blockers', () => {
    const events = toEvents([
      g('b', '2026-12-08T10:00:00', '2026-12-08T11:00:00', { webLink: 'https://evil.example/x', location: { displayName: ' Büro ' } }),
      g('a', '2026-12-08T08:00:00', '2026-12-08T09:00:00', { webLink: 'https://outlook.office365.com/owa/?itemid=1', subject: '  ' }),
      g('c', '2026-12-08T08:00:00', '2026-12-08T09:00:00', { isCancelled: true }),
    ], new Map([['b', 'Privat']]))
    expect(events).toEqual([
      { id: 'a', title: '(ohne Titel)', start: '2026-12-08 08:00:00', end: '2026-12-08 09:00:00', allDay: false, showAs: 'busy', location: null, link: 'https://outlook.office365.com/owa/?itemid=1', blockerOf: null, customer: null, kind: null },
      { id: 'b', title: 'b', start: '2026-12-08 10:00:00', end: '2026-12-08 11:00:00', allDay: false, showAs: 'busy', location: 'Büro', link: null, blockerOf: 'Privat', customer: null, kind: null },
    ])
  })

  it('shows the customer of an appointment or of its series, never on blockers', () => {
    const acme = { id: 7, name: 'Acme GmbH' }
    const meier = { id: 8, name: 'Erika Meier' }
    const links = new Map([['single', acme], ['series', meier], ['blocker', acme]])
    const events = toEvents([
      g('single', '2026-12-08T08:00:00', '2026-12-08T09:00:00'),
      g('occurrence', '2026-12-08T09:00:00', '2026-12-08T10:00:00', { seriesMasterId: 'series' }),
      g('other', '2026-12-08T10:00:00', '2026-12-08T11:00:00'),
      g('blocker', '2026-12-08T11:00:00', '2026-12-08T12:00:00'),
    ], new Map([['blocker', 'Privat']]), links)
    expect(events.map(e => [e.id, e.customer?.name ?? null])).toEqual([['single', 'Acme GmbH'], ['occurrence', 'Erika Meier'], ['other', null], ['blocker', null]])
    // A link of the appointment itself comes before the series'.
    expect(customerOf(new Map([['x', acme], ['series', meier]]), 'x', 'series')).toEqual(acme)
    expect(customerOf(links, 'none', null)).toBeNull()
    expect(linkId('occurrence', 'series')).toBe('series')
    expect(linkId('single', null)).toBe('single')
  })

  it('keeps the kind of an appointment as an Outlook category and links phone and address', () => {
    expect(kindOf(['Rot', 'Telefon'])).toBe('Telefon')
    expect(kindOf(null)).toBeNull()
    expect(withKind(['Rot', 'Teams', 'Nicht im Kalender-Link'], 'Vor Ort')).toEqual(['Rot', 'Nicht im Kalender-Link', 'Vor Ort'])
    expect(withKind(['Rot', 'Teams'], null)).toEqual(['Rot'])
    expect([undefined, null, '', 'Teams', 'Fax'].map(parseKind)).toEqual([undefined, null, null, 'Teams', false])
    expect(toEvents([g('a', '2026-12-08T08:00:00', '2026-12-08T09:00:00', { categories: ['Telefon'] })], new Map())[0]!.kind).toBe('Telefon')
    expect(locationLink('Telefon', '+49 (0) 2150 / 12-34')).toMatchObject({ href: 'tel:+4921501234' })
    expect(locationLink('Telefon', '0171 1234567')).toMatchObject({ href: 'tel:01711234567' })
    expect(locationLink('Telefon', 'ruft an')).toBeNull()
    expect(locationLink('Vor Ort', 'Weg 1, 40668 Meerbusch')).toMatchObject({ href: 'https://www.google.com/maps/search/?api=1&query=Weg%201%2C%2040668%20Meerbusch' })
    expect(locationLink(null, 'Büro')).toBeNull()
    expect(locationLink('Vor Ort', '  ')).toBeNull()
    expect([locationLabel('Telefon'), locationLabel('Vor Ort'), locationLabel(null)]).toEqual(['Telefonnummer', 'Adresse', 'Ort'])
  })

  it('reads the chosen customer of a form', () => {
    expect(parseCustomerId(undefined)).toBeUndefined()
    expect([null, '', 0].map(parseCustomerId)).toEqual([null, null, null])
    expect([7, '7'].map(parseCustomerId)).toEqual([7, 7])
    expect([-1, 1.5, 'x', {}].map(parseCustomerId).every(Number.isNaN)).toBe(true)
  })

  it('puts events on the local days they touch', () => {
    const events = toEvents([
      g('morning', '2026-12-08T07:00:00', '2026-12-08T08:30:00'),
      g('late', '2026-12-07T22:30:00', '2026-12-07T23:30:00'), // 23:30–00:30 Berlin: two days
      g('night', '2026-12-08T22:00:00', '2026-12-08T23:00:00'), // 23:00–00:00 Berlin: one day
      g('holiday', '2026-12-09T00:00:00', '2026-12-11T00:00:00', { isAllDay: true }),
      g('outside', '2026-12-20T07:00:00', '2026-12-20T08:00:00'),
    ], new Map())
    const days = toDays(events, '2026-12-07', 4, 'Europe/Berlin')
    expect(days.map(d => [d.date, d.events.map(e => `${e.id} ${e.from}-${e.to}`)])).toEqual([
      ['2026-12-07', ['late 23:30-null']],
      ['2026-12-08', ['late null-00:30', 'morning 08:00-09:30', 'night 23:00-24:00']],
      ['2026-12-09', ['holiday null-null']],
      ['2026-12-10', ['holiday null-null']],
    ])
    expect(toDays(events, '2026-12-08', 1, 'Europe/Berlin')[0]!.events.map(e => e.id)).toEqual(['late', 'morning', 'night'])
    expect(midnightUtc('2026-12-07', 'Europe/Berlin')).toBe('2026-12-06T23:00:00Z')
    expect(midnightUtc('2027-07-01', 'Europe/Berlin')).toBe('2027-06-30T22:00:00Z')
  })

  it('counts weeks from Monday', () => {
    expect(mondayOf('2026-12-07')).toBe('2026-12-07')
    expect(mondayOf('2026-12-13')).toBe('2026-12-07')
    expect(mondayOf('2027-01-01')).toBe('2026-12-28')
    expect(dayLabel('2026-12-07')).toBe('Mo 07.12.')
    expect(weekLabel('2026-12-07')).toBe('7.–13. Dezember 2026')
    expect(weekLabel('2026-12-28')).toBe('28. Dezember 2026 – 3. Januar 2027')
    expect(weekNumber('2026-12-07')).toBe(50)
    expect(weekNumber('2027-01-01')).toBe(53)
    expect(weekNumber('2027-01-04')).toBe(1)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})
