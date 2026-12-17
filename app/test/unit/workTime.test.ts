import { describe, expect, it } from 'vitest'
import { clockDuration, clockText, hoursFromClock, parseClock, prefillFromQuery, quarterHoursMilli, workedMinutes } from '../../shared/lib/workTime'

describe('working time from start and end', () => {
  it('reads clock times', () => {
    expect(parseClock('09:05')).toBe(545)
    expect(parseClock('9:05')).toBe(545)
    expect(parseClock('23:59:00')).toBe(1439)
    expect(parseClock('24:00')).toBeNull()
    expect(parseClock('9.05')).toBeNull()
    expect(parseClock('')).toBeNull()
    expect(clockText(545)).toBe('09:05')
  })

  it('rounds up to started quarter hours', () => {
    expect(quarterHoursMilli(15)).toBe(250)
    expect(quarterHoursMilli(16)).toBe(500)
    expect(quarterHoursMilli(1)).toBe(250)
    expect(quarterHoursMilli(60)).toBe(1000)
    expect(quarterHoursMilli(130)).toBe(2250) // 2:10 → 2,25 h
  })

  it('counts work past midnight', () => {
    expect(workedMinutes(22 * 60, 90)).toBe(210)
    expect(workedMinutes(600, 600)).toBe(0)
  })

  it('turns start and end into billed hours', () => {
    expect(hoursFromClock('09:00', '11:10')).toEqual({ startTime: '09:00', endTime: '11:10', minutes: 130, quantityMilli: 2250 })
    expect(hoursFromClock('22:00', '01:30')).toMatchObject({ minutes: 210, quantityMilli: 3500 })
    expect(hoursFromClock('9', '11')).toContain('Uhrzeit')
    expect(hoursFromClock('10:00', '10:00')).toContain('gleich')
    expect(clockDuration(130)).toBe('2:10')
  })

  it('takes date, start and end from a link, ignoring broken values', () => {
    expect(prefillFromQuery({ date: '2026-12-17', start: '9:05', end: '11:10' })).toEqual({ workDate: '2026-12-17', startTime: '09:05', endTime: '11:10' })
    expect(prefillFromQuery({ date: '2026-02-31', start: '25:00', end: ['10:00'] })).toEqual({ endTime: '10:00' })
    expect(prefillFromQuery({ date: '2026-13-01', start: 7 })).toEqual({})
    expect(prefillFromQuery({})).toEqual({})
  })
})
