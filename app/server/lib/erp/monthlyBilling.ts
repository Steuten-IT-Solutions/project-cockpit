// Monthly collective invoice for time entries: on the first day of each month, early in the
// morning (local time), every customer's open time entries of the previous month and before
// become one invoice draft. Waiting for the new month means work typed in late on the last
// day is included. Drafts only: checking, finalizing and sending stay by hand, like the
// drafts of recurring invoices.

/** When the run starts on the first day of the month, local time: 06:00 (the 15-minute job after it). */
export const BILLING_MINUTE = 6 * 60

/** Local date ("YYYY-MM-DD") and minutes after midnight in the given time zone. */
export function localClock(timezone: string, now: Date): { date: string, minutes: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(p => [p.type, p.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) }
}

/** Last day of a month: "2026-02-28" for "2026-02". */
export function monthEnd(month: string): string {
  const [year, m] = month.split('-').map(Number) as [number, number]
  // Day 0 of the next month is the last day of this one (UTC, so no time zone shifts the date).
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

/** The month before ("2026-12" for "2027-01"). */
export function previousMonth(month: string): string {
  const [year, m] = month.split('-').map(Number) as [number, number]
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`
}

/**
 * The latest month ("YYYY-MM") whose billing time has passed: the previous month from 06:00 on
 * the 1st, before that the month before it. A missed run (server down at 06:00) is thereby
 * caught up by the next run.
 */
export function billingMonth(timezone: string, now: Date): string {
  const { date, minutes } = localClock(timezone, now)
  const last = previousMonth(date.slice(0, 7))
  return date.endsWith('-01') && minutes < BILLING_MINUTE ? previousMonth(last) : last
}
