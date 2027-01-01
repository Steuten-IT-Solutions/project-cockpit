// Working time from a start and an end time ("09:00" to "11:10"), billed to the
// minute: 2 h 10 min become 2.166 hours. Shared by the time form (to show the billed
// hours while typing) and the server (which computes the stored quantity, so
// the browser cannot send a different number).

/** Minutes after midnight for "9:05" or "09:05" (what <input type="time"> sends), else null. */
export function parseClock(input: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(input.trim())
  if (m === null) return null
  const hours = Number(m[1])
  const minutes = Number(m[2])
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null
}

/**
 * Minutes between start and end. An end before the start means work past midnight
 * (22:00 to 01:30 = 3.5 hours); the same time for both is no work at all (0).
 */
export function workedMinutes(start: number, end: number): number {
  return end >= start ? end - start : end + 24 * 60 - start
}

/**
 * Hours in thousandths (the unit of quantity_milli) for the worked minutes. Most minutes have
 * no exact value in thousandths (20 min = 0.333… h); they are rounded down, so that a customer
 * never pays for more than the time worked. The difference is below 4 seconds per entry.
 */
export function hoursMilli(minutes: number): number {
  return Math.floor(minutes * 1000 / 60)
}

/** "2:10" for 130 minutes, to show hours and minutes next to the decimal hours. */
export function clockDuration(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** "09:05" for 545 minutes after midnight: how start and end are stored and shown. */
export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** Worked minutes and billed hours (thousandths) for a start and an end, or a message for the form. */
export function hoursFromClock(start: string, end: string): { startTime: string, endTime: string, minutes: number, quantityMilli: number } | string {
  const from = parseClock(start)
  const to = parseClock(end)
  if (from === null || to === null) return 'Bitte Beginn und Ende als Uhrzeit angeben, z. B. 09:00 und 11:30.'
  const minutes = workedMinutes(from, to)
  if (minutes === 0) return 'Beginn und Ende sind gleich: bitte die Uhrzeiten prüfen.'
  return { startTime: clockText(from), endTime: clockText(to), minutes, quantityMilli: hoursMilli(minutes) }
}

/**
 * Prefill for the time form from a link, e.g. from the stopwatch widget on the phone or the
 * app shortcut: /erp/time?date=2026-12-17&start=09:00&end=11:10. Only well-formed values are
 * taken; anything else is ignored, so a broken link opens an empty form instead of an error.
 */
export function prefillFromQuery(query: Record<string, unknown>): { workDate?: string, startTime?: string, endTime?: string } {
  const text = (value: unknown) => (typeof value === 'string' ? value : Array.isArray(value) && typeof value[0] === 'string' ? value[0] : '')
  const result: { workDate?: string, startTime?: string, endTime?: string } = {}
  const date = text(query.date)
  // A real calendar day only: 2026-02-31 would come back as March 3rd.
  const parsed = new Date(`${date}T00:00:00Z`)
  if (/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date)) result.workDate = date
  const start = parseClock(text(query.start))
  if (start !== null) result.startTime = clockText(start)
  const end = parseClock(text(query.end))
  if (end !== null) result.endTime = clockText(end)
  return result
}
