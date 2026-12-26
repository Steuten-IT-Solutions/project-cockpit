// Bug reports of the company apps ("Fehler melden"), as the page /bug-reports shows them.

/** Done reports are deleted this many days later; the data processing agreement promises it. */
export const KEEP_DONE_DAYS = 30

export interface BugReport {
  id: number
  kompanie: string
  receivedAt: string
  doneAt: string | null
  /** The screenshot itself is fetched on its own (/api/bug-reports/<id>/screenshot). */
  hasScreenshot: boolean
  description: string
  expected: string
  page: string
  version: string
  variant: string
  userAgent: string
  role: string
  /** Only if the member chose to send it. */
  name: string | null
  lastError: string | null
}

/**
 * The report as text for passing it on to whoever fixes the bug (an issue, Claude). Without the
 * name; the description is the member's own text and may still name people, so read it first.
 */
export function bugReportText(r: BugReport): string {
  const lines = [`Beschreibung: ${r.description}`]
  if (r.expected !== '') lines.push(`Erwartet: ${r.expected}`)
  if (r.page !== '') lines.push(`Seite: ${r.page}`)
  lines.push(`App-Version: ${r.version} (${r.variant})`)
  if (r.userAgent !== '') lines.push(`Gerät/Browser: ${r.userAgent}`)
  lines.push(`Rolle: ${r.role}`)
  if (r.lastError !== null) lines.push(`Letzte Fehlermeldung: ${r.lastError}`)
  return lines.join('\n')
}
