import { describe, expect, it } from 'vitest'
import { billingMonth, localClock, monthEnd, previousMonth } from '../../server/lib/erp/monthlyBilling'

const BERLIN = 'Europe/Berlin'

describe('monthly billing of time entries', () => {
  it('finds month ends and previous months', () => {
    expect(monthEnd('2026-02')).toBe('2026-02-28')
    expect(monthEnd('2028-02')).toBe('2028-02-29')
    expect(monthEnd('2026-12')).toBe('2026-12-31')
    expect(previousMonth('2027-01')).toBe('2026-12')
    expect(previousMonth('2026-10')).toBe('2026-09')
  })

  it('reads the local clock', () => {
    // 22:30 UTC on 31 Dec is 23:30 in Berlin (winter time), 1 Jan 00:30 the next hour.
    expect(localClock(BERLIN, new Date('2026-12-31T22:30:00Z'))).toEqual({ date: '2026-12-31', minutes: 23 * 60 + 30 })
    expect(localClock(BERLIN, new Date('2026-12-31T23:30:00Z'))).toEqual({ date: '2027-01-01', minutes: 30 })
  })

  it('bills the previous month from 06:00 on the 1st', () => {
    expect(billingMonth(BERLIN, new Date('2026-12-16T18:00:00Z'))).toBe('2026-11')
    expect(billingMonth(BERLIN, new Date('2026-12-31T23:30:00Z'))).toBe('2026-11') // 1 Jan 00:30: not yet
    expect(billingMonth(BERLIN, new Date('2027-01-01T04:59:00Z'))).toBe('2026-11') // 05:59
    expect(billingMonth(BERLIN, new Date('2027-01-01T05:00:00Z'))).toBe('2026-12') // 06:00
    expect(billingMonth(BERLIN, new Date('2027-01-20T12:00:00Z'))).toBe('2026-12')
    // Summer time: 06:00 in Berlin is 04:00 UTC.
    expect(billingMonth(BERLIN, new Date('2027-07-01T04:00:00Z'))).toBe('2027-06')
  })
})
