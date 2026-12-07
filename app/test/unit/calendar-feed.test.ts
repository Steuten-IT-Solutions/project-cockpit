import { describe, expect, it } from 'vitest'
import { escapeText, fold, TOKEN_PATTERN, toIcs } from '../../server/lib/calendar/feed'

const at = (dateTime: string) => ({ dateTime, timeZone: 'UTC' })

describe('calendar feed', () => {
  it('escapes text and folds long lines without splitting characters', () => {
    expect(escapeText('a;b,c\\d\r\ne')).toBe('a\\;b\\,c\\\\d\\ne')
    const line = `DESCRIPTION:${'ä'.repeat(60)}`
    const folded = fold(line)
    expect(folded.split('\r\n ').every(part => Buffer.byteLength(part) <= 75)).toBe(true)
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })

  it('writes the appointments without blockers, cancelled and excluded ones', () => {
    const ics = toIcs([
      { id: 'a', subject: 'Kunde, Projekt; Start', start: at('2026-12-08T08:00:00.0000000'), end: at('2026-12-08T09:30:00.0000000'), location: { displayName: 'Büro' }, body: { contentType: 'text', content: 'Agenda\n1. Punkt' }, showAs: 'busy' },
      { id: 'b', subject: 'Urlaub', isAllDay: true, start: at('2026-12-24T00:00:00.0000000'), end: at('2026-12-27T00:00:00.0000000'), showAs: 'oof', sensitivity: 'private' },
      { id: 'c', subject: 'Frei', start: at('2026-12-09T08:00:00'), end: at('2026-12-09T09:00:00'), showAs: 'free' },
      { id: 'blocker', subject: 'Blocker: Privat', start: at('2026-12-10T08:00:00'), end: at('2026-12-10T09:00:00') },
      { id: 'gone', subject: 'Abgesagt', isCancelled: true, start: at('2026-12-11T08:00:00'), end: at('2026-12-11T09:00:00') },
      { id: 'closed', subject: 'Nicht buchbar', start: at('2026-12-12T08:00:00'), end: at('2026-12-12T17:00:00'), categories: ['Rot', 'Nicht im Kalender-Link'] },
    ], new Set(['blocker']), 'Firma', Date.parse('2026-12-07T10:00:00Z'))
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3)
    expect(ics).not.toMatch(/Blocker|Abgesagt|Nicht buchbar/)
    expect(ics).toContain('DTSTART:20261208T080000Z\r\nDTEND:20261208T093000Z\r\nSUMMARY:Kunde\\, Projekt\\; Start\r\nLOCATION:Büro\r\nDESCRIPTION:Agenda\\n1. Punkt')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261227')
    expect(ics).toContain('CLASS:PRIVATE')
    expect(ics).toMatch(/SUMMARY:Frei\r\nTRANSP:TRANSPARENT/)
    // The same appointment keeps its UID, so a subscribing calendar updates it.
    const uid = (text: string) => /UID:(\S+)/.exec(text)![1]
    expect(uid(toIcs([{ id: 'a', subject: 'x', start: at('2026-12-08T08:00:00'), end: at('2026-12-08T09:00:00') }], new Set(), 'F', 0))).toBe(uid(ics))
  })

  it('accepts only well-formed tokens', () => {
    expect(TOKEN_PATTERN.test('A'.repeat(43))).toBe(true)
    expect(TOKEN_PATTERN.test('A'.repeat(42))).toBe(false)
    expect(TOKEN_PATTERN.test(`${'A'.repeat(42)}/`)).toBe(false)
  })
})
