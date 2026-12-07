// Date arithmetic of the calendar view on whole local days ('YYYY-MM-DD'); noon UTC avoids
// any summer-time edge. Used by the page and tested in test/unit/calendar.test.ts.

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

const noon = (date: string) => Date.parse(`${date}T12:00:00Z`)

export function addDays(date: string, days: number): string {
  return new Date(noon(date) + days * 86400_000).toISOString().slice(0, 10)
}

/** The Monday of the week of the date (weeks start on Monday). */
export function mondayOf(date: string): string {
  const weekday = new Date(noon(date)).getUTCDay()
  return addDays(date, weekday === 0 ? -6 : 1 - weekday)
}

/** "Mo 07.12." */
export function dayLabel(date: string): string {
  return `${WEEKDAYS[new Date(noon(date)).getUTCDay()]} ${date.slice(8, 10)}.${date.slice(5, 7)}.`
}

/** "7.–13. Dezember 2026", or across months "28. Dezember 2026 – 3. Januar 2027". */
export function weekLabel(monday: string): string {
  const sunday = addDays(monday, 6)
  const d = (date: string) => Number(date.slice(8, 10))
  const m = (date: string) => MONTHS[Number(date.slice(5, 7)) - 1]
  if (monday.slice(0, 7) === sunday.slice(0, 7)) return `${d(monday)}.–${d(sunday)}. ${m(sunday)} ${sunday.slice(0, 4)}`
  return `${d(monday)}. ${m(monday)} ${monday.slice(0, 4)} – ${d(sunday)}. ${m(sunday)} ${sunday.slice(0, 4)}`
}

/** ISO week number (KW). */
export function weekNumber(date: string): number {
  const thursday = addDays(mondayOf(date), 3)
  const firstThursday = addDays(mondayOf(`${thursday.slice(0, 4)}-01-04`), 3)
  return Math.round((noon(thursday) - noon(firstThursday)) / (7 * 86400_000)) + 1
}

/** Local date and time of a UTC time 'YYYY-MM-DD HH:MM:SS' in a zone: ['YYYY-MM-DD', 'HH:MM']. */
export function localParts(utc: string, zone: string): [string, string] {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(`${utc.replace(' ', 'T')}Z`)).map(x => [x.type, x.value]))
  return [`${p.year}-${p.month}-${p.day}`, `${p.hour}:${p.minute}`]
}

/**
 * When an appointment is, for the appointment card: "Di 08.12., 09:00–10:00",
 * "Di 08.12. 22:00 – Mi 09.12. 02:00", "Di 08.12., ganztägig".
 * @param start UTC 'YYYY-MM-DD HH:MM:SS'; for all-day appointments midnight of the date (end exclusive)
 */
export function periodLabel(start: string, end: string, allDay: boolean, zone: string): string {
  if (allDay) {
    const first = start.slice(0, 10)
    const last = addDays(end.slice(0, 10), -1)
    return last <= first ? `${dayLabel(first)}, ganztägig` : `${dayLabel(first)} – ${dayLabel(last)}, ganztägig`
  }
  const [startDay, startTime] = localParts(start, zone)
  const [endDay, endTime] = localParts(end, zone)
  if (endDay === startDay) return `${dayLabel(startDay)}, ${startTime}–${endTime}`
  if (endTime === '00:00' && endDay === addDays(startDay, 1)) return `${dayLabel(startDay)}, ${startTime}–24:00`
  return `${dayLabel(startDay)} ${startTime} – ${dayLabel(endDay)} ${endTime}`
}
