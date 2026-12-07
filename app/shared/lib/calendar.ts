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
