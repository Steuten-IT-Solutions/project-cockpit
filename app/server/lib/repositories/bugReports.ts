import { and, desc, eq, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm'
import { type BugReport, KEEP_DONE_DAYS } from '#shared/lib/bugReports'
import { bugReportCounts, bugReports, reportInstallations } from '../../database/schema'
import type { Database } from '../db'
import { isRecord } from '../text'
import { utc } from '../time'

// Bug reports in MariaDB (migration 0008): the page's side. The receiver writes them
// (IncomingReportRepository). They hold names and screenshots of club members, so they stay on
// this server and deleting removes the whole row. Until December 2026 each report became a GitHub
// issue and its content was cleared here: such rows have the payload "{}" and are not shown.

const HAS_CONTENT = ne(bugReports.payload, '{}')

/** The stored fields; tolerant, since the report was validated when it arrived. */
function fieldsOf(payload: string) {
  let f: unknown
  try {
    f = JSON.parse(payload)
  }
  catch {
    f = null
  }
  const data = isRecord(f) ? f : {}
  const optional = (k: string): string | null => typeof data[k] === 'string' ? data[k] : null
  const text = (k: string): string => optional(k) ?? ''
  return {
    description: text('description'), expected: text('expected'), page: text('page'), version: text('version'), variant: text('variant'),
    userAgent: text('userAgent'), role: text('role'), name: optional('name'), lastError: optional('lastError'),
  }
}

export class BugReportRepository {
  constructor(private readonly db: Database) {}

  /** Open reports first, newest first. */
  async list(): Promise<BugReport[]> {
    const rows = await this.db.select({
      id: bugReports.id, kompanie: bugReports.kompanie, payload: bugReports.payload, receivedAt: bugReports.receivedAt, doneAt: bugReports.doneAt,
      hasScreenshot: sql<number>`${bugReports.screenshot} IS NOT NULL`,
    }).from(bugReports).where(HAS_CONTENT).orderBy(desc(isNull(bugReports.doneAt)), desc(bugReports.id)).limit(500)
    return rows.map(({ payload, hasScreenshot, ...row }) => ({ ...row, hasScreenshot: Number(hasScreenshot) === 1, ...fieldsOf(payload) }))
  }

  async openCount(): Promise<number> {
    return this.db.$count(bugReports, and(HAS_CONTENT, isNull(bugReports.doneAt)))
  }

  async screenshot(id: number): Promise<{ data: Buffer, type: string } | null> {
    const [row] = await this.db.select({ data: bugReports.screenshot, type: bugReports.screenshotType }).from(bugReports).where(eq(bugReports.id, id))
    return row === undefined || row.data === null || row.type === null ? null : { data: row.data, type: row.type }
  }

  /** Marks a report as done (a time) or open again (null). */
  async setDone(id: number, at: string | null): Promise<void> {
    await this.db.update(bugReports).set({ doneAt: at }).where(and(eq(bugReports.id, id), HAS_CONTENT))
  }

  async delete(id: number): Promise<void> {
    await this.db.delete(bugReports).where(eq(bugReports.id, id))
  }

  /** Removes done reports after KEEP_DONE_DAYS, old counters and secrets of installations that went quiet (UTC). */
  async prune(now: number): Promise<void> {
    const ms = now * 1000
    await this.db.delete(bugReports).where(and(isNotNull(bugReports.doneAt), lt(bugReports.doneAt, utc(-KEEP_DONE_DAYS * 86400, ms))))
    // Hour buckets are 'YYYYMMDDHH' in UTC, like gmdate('YmdH').
    const hour = new Date(ms - 2 * 86400 * 1000).toISOString().slice(0, 13).replace(/[-T]/g, '')
    await this.db.delete(bugReportCounts).where(lt(bugReportCounts.hour, hour))
    await this.db.delete(reportInstallations).where(lt(reportInstallations.lastSeen, utc(-365 * 86400, ms)))
  }
}
