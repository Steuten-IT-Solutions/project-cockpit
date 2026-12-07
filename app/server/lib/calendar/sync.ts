import type { Pool } from 'mysql2/promise'
import type { CalendarSettings, CalendarSourceInfo } from '#shared/types/calendar'
import type { Crypto } from '../crypto'
import { exec, one, rows } from '../erp/sql'
import { type GraphClient, GraphError } from '../graph/client'
import { graphProblem, type MicrosoftGraph } from '../graph/microsoft'
import { withLock } from '../lock'
import { cut } from '../text'
import { type BusyTime, busyTimes, IcsError } from './ics'

// Calendar sync: reads the other calendars (private Google calendar, the employer's Outlook
// calendar) by their secret iCal address and keeps one "busy" blocker per appointment in a
// Microsoft 365 calendar. Microsoft Bookings counts busy times of its staff's calendars, so
// these appointments can no longer be booked over; colleagues see "busy" in the scheduling view.
//
// The blockers carry no details ("Blocker: Privat") and are marked private. The cockpit
// remembers each blocker it made (calendar_blockers), so a moved appointment moves its
// blocker and a deleted one removes it. It only ever touches events it created itself.
//
// Runs with the background jobs every 15 minutes and from "Jetzt abgleichen". When reading a
// calendar fails, its blockers stay as they are: a broken address must not empty the calendar.

/** How far ahead blockers are kept (Bookings shows at most a few months ahead). */
export const DAYS_AHEAD = 180
/** Changes at Microsoft per run; the rest follows in the next run (protects against throttling). */
export const WRITES_PER_RUN = 200
const MAX_BYTES = 10 * 1024 * 1024
const TIMEOUT = 30_000
const LOCK = 'cockpit_calendar'
/** Marks the cockpit's events at Microsoft, so they can be found even without the database. */
const MARKER = 'String {5b7e2c1a-93d4-4f0e-8a61-2c9f4d7b3e15} Name CockpitBlocker'

export type { CalendarSettings, CalendarSourceInfo }

/** A blocker the cockpit made, as remembered in calendar_blockers. */
export interface Blocker {
  id: number
  sourceId: number
  key: string
  mailbox: string
  eventId: string
  start: number
  end: number
}

export interface Plan {
  create: BusyTime[]
  move: { blocker: Blocker, busy: BusyTime }[]
  /** Delete at Microsoft, then forget. */
  remove: Blocker[]
  /** Over: forget without touching the event (it stays in the calendar as history). */
  forget: Blocker[]
}

/**
 * What to change so that the blockers match the busy times. Pure, so it is unit-tested.
 * @param desired busy times of one calendar, or [] to remove all its blockers
 * @param present ids of the events in the target calendar now, to notice blockers deleted by hand
 */
export function plan(desired: BusyTime[], existing: Blocker[], mailbox: string, now: number, present: Set<string> | null = null): Plan {
  const result: Plan = { create: [], move: [], remove: [], forget: [] }
  const wanted = new Map(desired.map(b => [b.key, b]))
  const kept = new Set<string>()
  for (const blocker of existing) {
    // Over, or deleted by hand in Outlook (then it is made again below if still wanted).
    if (blocker.end <= now || (present !== null && blocker.mailbox === mailbox && !present.has(blocker.eventId))) {
      result.forget.push(blocker)
      continue
    }
    const busy = wanted.get(blocker.key)
    // A blocker in another mailbox (the target was changed) is removed there and made anew.
    if (busy === undefined || blocker.mailbox !== mailbox) {
      result.remove.push(blocker)
      continue
    }
    kept.add(blocker.key)
    if (busy.start !== blocker.start || busy.end !== blocker.end) result.move.push({ blocker, busy })
  }
  for (const busy of desired) {
    if (!kept.has(busy.key)) result.create.push(busy)
  }
  return result
}

/** The secret address as typed, made usable: webcal:// (Google, Apple) is the same as https://. Null if it is not an https address. */
export function normalizeUrl(raw: string): string | null {
  const value = raw.trim().replace(/^webcals?:\/\//i, 'https://')
  if (value.length > 2000) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname !== '' ? url.toString() : null
  }
  catch {
    return null
  }
}

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const fromSql = (value: string) => Date.parse(`${value.replace(' ', 'T')}Z`)
const graphTime = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, 19), timeZone: 'UTC' })

export interface SyncResult {
  created: number
  moved: number
  removed: number
  /** Calendars that could not be read, with the reason. */
  failed: string[]
  /** Not everything fitted into this run. */
  more: boolean
}

/** German summary for the job log and the button. */
export function syncSummary(result: SyncResult): string {
  const changes = result.created + result.moved + result.removed
  const parts = [changes === 0 ? 'Kalender: alles aktuell' : `Kalender: ${result.created} Blocker neu, ${result.moved} verschoben, ${result.removed} entfernt`]
  if (result.more) parts.push('Rest folgt beim nächsten Lauf')
  return parts.join(', ')
}

export class CalendarSync {
  constructor(
    private readonly pool: Pool,
    private readonly crypto: Crypto,
    private readonly graph: MicrosoftGraph,
    /** Time zone for all-day appointments, e.g. Europe/Berlin. */
    private readonly zone: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly clock: () => number = Date.now,
  ) {}

  async settings(): Promise<CalendarSettings> {
    const row = await one<{ mailbox: string | null, enabled: number }>(this.pool, 'SELECT mailbox, enabled FROM calendar_settings WHERE id = 1')
    const now = sqlTime(this.clock())
    const sources = await rows<{ id: number, name: string, url: string, enabled: number, lastSyncAt: string | null, lastError: string | null, lastCount: number | null, blockers: number }>(this.pool,
      `SELECT s.id, s.name, s.url, s.enabled, s.last_sync_at AS lastSyncAt, s.last_error AS lastError, s.last_count AS lastCount,
        (SELECT COUNT(*) FROM calendar_blockers b WHERE b.source_id = s.id AND b.end_at > ?) AS blockers
       FROM calendar_sources s ORDER BY s.name, s.id`, [now])
    return {
      mailbox: row?.mailbox ?? null,
      enabled: Boolean(row?.enabled),
      sources: sources.map(s => ({
        id: s.id,
        name: s.name,
        // Only the host is shown: the address itself is a secret like a password.
        host: this.host(s.url),
        enabled: Boolean(s.enabled),
        lastSyncAt: s.lastSyncAt,
        lastError: s.lastError,
        lastCount: s.lastCount,
        blockers: Number(s.blockers),
      })),
    }
  }

  private host(encrypted: string): string {
    try {
      return new URL(this.crypto.decrypt(encrypted)).hostname
    }
    catch {
      return '?'
    }
  }

  async saveSettings(mailbox: string | null, enabled: boolean, now: string): Promise<void> {
    await exec(this.pool, `INSERT INTO calendar_settings (id, mailbox, enabled, updated_at) VALUES (1, ?, ?, ?)
      ON DUPLICATE KEY UPDATE mailbox = VALUES(mailbox), enabled = VALUES(enabled), updated_at = VALUES(updated_at)`, [mailbox, enabled ? 1 : 0, now])
  }

  async addSource(name: string, url: string, now: string): Promise<number> {
    const result = await exec(this.pool, 'INSERT INTO calendar_sources (name, url, enabled, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
      [name, this.crypto.encrypt(url), now, now])
    return result.insertId
  }

  /** Changes name and switch; a new address only when one is given (the old one is never shown). */
  async updateSource(id: number, name: string, url: string | null, enabled: boolean, now: string): Promise<boolean> {
    const result = url === null
      ? await exec(this.pool, 'UPDATE calendar_sources SET name = ?, enabled = ?, updated_at = ? WHERE id = ?', [name, enabled ? 1 : 0, now, id])
      : await exec(this.pool, 'UPDATE calendar_sources SET name = ?, url = ?, enabled = ?, last_error = NULL, updated_at = ? WHERE id = ?',
          [name, this.crypto.encrypt(url), enabled ? 1 : 0, now, id])
    return result.affectedRows > 0
  }

  /** Forgets the calendar; its blockers are removed at Microsoft by the next sync (they then belong to no calendar). */
  async deleteSource(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM calendar_sources WHERE id = ?', [id])).affectedRows > 0
  }

  /** One sync under its own lock; null if another one is running, 'off' if there was nothing to do. */
  run(): Promise<SyncResult | 'off' | null> {
    return withLock(this.pool, LOCK, () => this.sync())
  }

  private async sync(): Promise<SyncResult | 'off'> {
    const now = this.clock()
    const settings = await one<{ mailbox: string | null, enabled: number }>(this.pool, 'SELECT mailbox, enabled FROM calendar_settings WHERE id = 1')
    const enabled = Boolean(settings?.enabled) && settings?.mailbox != null
    const pending = await one<{ n: number }>(this.pool, 'SELECT COUNT(*) AS n FROM calendar_blockers WHERE end_at > ?', [sqlTime(now)])
    // Switched off and nothing left to clean up: nothing to do, not even a sign-in at Microsoft.
    if (!enabled && Number(pending?.n ?? 0) === 0) {
      await exec(this.pool, 'DELETE FROM calendar_blockers WHERE end_at <= ?', [sqlTime(now)])
      return 'off'
    }
    const client = await this.graph.client()
    if (client === null) throw new Error('Microsoft 365 ist nicht eingerichtet (ERP → Einstellungen → Microsoft 365).')
    const mailbox = settings?.mailbox ?? ''

    const result: SyncResult = { created: 0, moved: 0, removed: 0, failed: [], more: false }
    let budget = WRITES_PER_RUN
    const sources = await rows<{ id: number, name: string, url: string, enabled: number }>(this.pool, 'SELECT id, name, url, enabled FROM calendar_sources ORDER BY id')
    const blockers = await this.blockers()
    const bySource = new Map<number, Blocker[]>()
    for (const b of blockers) bySource.set(b.sourceId, [...(bySource.get(b.sourceId) ?? []), b])

    try {
      const present = enabled ? await this.present(client, mailbox, now) : null
      for (const source of sources) {
        let desired: BusyTime[] = []
        if (enabled && source.enabled) {
          try {
            desired = await this.read(this.crypto.decrypt(source.url), now)
          }
          catch (e) {
            const reason = e instanceof IcsError || e instanceof ReadError ? e.message : `Kalender nicht lesbar: ${(e as Error).message}`
            result.failed.push(`${source.name}: ${reason}`)
            await exec(this.pool, 'UPDATE calendar_sources SET last_error = ? WHERE id = ?', [cut(reason, 500), source.id])
            continue // keep its blockers as they are
          }
        }
        budget = await this.apply(client, source.name, source.id, plan(desired, bySource.get(source.id) ?? [], mailbox, now, present), mailbox, budget, result)
        await exec(this.pool, 'UPDATE calendar_sources SET last_sync_at = ?, last_error = NULL, last_count = ? WHERE id = ?',
          [sqlTime(now), enabled && source.enabled ? desired.length : null, source.id])
      }
      // Blockers of calendars deleted in the meantime.
      const known = new Set(sources.map(s => s.id))
      for (const [sourceId, list] of bySource) {
        if (!known.has(sourceId)) budget = await this.apply(client, '', sourceId, plan([], list, mailbox, now), mailbox, budget, result)
      }
    }
    catch (e) {
      if (e instanceof GraphError) throw new Error(graphProblem(e), { cause: e })
      throw e
    }
    finally {
      await this.graph.remember(client, sqlTime(now))
    }
    return result
  }

  /** The budget of this run is used up: the rest follows in the next run. */
  private stop(result: SyncResult): number {
    result.more = true
    return 0
  }

  /** Ids of all events in the target calendar within the synced period (a few paged requests). */
  private async present(client: GraphClient, mailbox: string, now: number): Promise<Set<string>> {
    const ids = new Set<string>()
    const from = new Date(now - 86400_000).toISOString().slice(0, 19)
    const to = new Date(now + (DAYS_AHEAD + 1) * 86400_000).toISOString().slice(0, 19)
    let path: string | null = `/users/${encodeURIComponent(mailbox)}/calendarView?startDateTime=${from}Z&endDateTime=${to}Z&$select=id&$top=500`
    for (let page = 0; path !== null && page < 50; page++) {
      const data: { value: { id: string }[], '@odata.nextLink'?: string } = await client.json('GET', path)
      for (const event of data.value) ids.add(event.id)
      const next = data['@odata.nextLink']
      // The next link is a full address; the client wants the part after /v1.0.
      path = next === undefined ? null : next.slice(next.indexOf('/v1.0/') + 5)
    }
    return ids
  }

  private async blockers(): Promise<Blocker[]> {
    const list = await rows<{ id: number, sourceId: number, key: string, mailbox: string, eventId: string, startAt: string, endAt: string }>(this.pool,
      `SELECT id, source_id AS sourceId, uid_key AS \`key\`, mailbox, event_id AS eventId, start_at AS startAt, end_at AS endAt
       FROM calendar_blockers ORDER BY id`)
    return list.map(b => ({ id: b.id, sourceId: b.sourceId, key: b.key, mailbox: b.mailbox, eventId: b.eventId, start: fromSql(b.startAt), end: fromSql(b.endAt) }))
  }

  /** Reads and parses one calendar. */
  private async read(url: string, now: number): Promise<BusyTime[]> {
    let response: Response
    try {
      response = await this.fetchImpl(url, { headers: { Accept: 'text/calendar, */*;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT) })
    }
    catch {
      throw new ReadError('Der Kalender ist nicht erreichbar.')
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      await response.body?.cancel()
      throw new ReadError(`Die Adresse gilt nicht mehr (HTTP ${response.status}). Wurde sie zurückgesetzt oder die Veröffentlichung beendet?`)
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new ReadError(`Der Kalender antwortet mit HTTP ${response.status}.`)
    }
    if (Number(response.headers.get('content-length') ?? '0') > MAX_BYTES) {
      await response.body?.cancel()
      throw new ReadError('Der Kalender ist größer als 10 MB.')
    }
    const data = Buffer.from(await response.arrayBuffer())
    if (data.length > MAX_BYTES) throw new ReadError('Der Kalender ist größer als 10 MB.')
    return busyTimes(data.toString('utf8'), now, now + DAYS_AHEAD * 86400_000, this.zone)
  }

  /** Carries out a plan at Microsoft as far as the budget goes; returns the budget left. */
  private async apply(client: GraphClient, name: string, sourceId: number, p: Plan, mailbox: string, budget: number, result: SyncResult): Promise<number> {
    if (p.forget.length > 0) await exec(this.pool, `DELETE FROM calendar_blockers WHERE id IN (${p.forget.map(() => '?').join(',')})`, p.forget.map(b => b.id))
    for (const blocker of p.remove) {
      if (budget <= 0) return this.stop(result)
      budget--
      await this.ignoreMissing(client.call('DELETE', `/users/${encodeURIComponent(blocker.mailbox)}/events/${encodeURIComponent(blocker.eventId)}`))
      await exec(this.pool, 'DELETE FROM calendar_blockers WHERE id = ?', [blocker.id])
      result.removed++
    }
    for (const { blocker, busy } of p.move) {
      if (budget <= 0) return this.stop(result)
      budget--
      const moved = await this.ignoreMissing(client.call('PATCH', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(blocker.eventId)}`,
        { json: { start: graphTime(busy.start), end: graphTime(busy.end) } }))
      if (moved) {
        await exec(this.pool, 'UPDATE calendar_blockers SET start_at = ?, end_at = ? WHERE id = ?', [sqlTime(busy.start), sqlTime(busy.end), blocker.id])
        result.moved++
      }
      else {
        // Deleted by hand in Outlook: make it again (the appointment still exists).
        await exec(this.pool, 'DELETE FROM calendar_blockers WHERE id = ?', [blocker.id])
        p.create.push(busy)
      }
    }
    for (const busy of p.create) {
      if (budget <= 0) return this.stop(result)
      budget--
      const event = await client.json<{ id: string }>('POST', `/users/${encodeURIComponent(mailbox)}/events`, { json: {
        subject: `Blocker: ${name}`,
        body: { contentType: 'text', content: `Vom Cockpit eingetragen, weil im Kalender „${name}“ ein Termin steht. Änderungen hier werden beim nächsten Abgleich überschrieben.` },
        start: graphTime(busy.start),
        end: graphTime(busy.end),
        showAs: 'busy',
        sensitivity: 'private',
        isReminderOn: false,
        responseRequested: false,
        allowNewTimeProposals: false,
        singleValueExtendedProperties: [{ id: MARKER, value: busy.key }],
      } })
      await exec(this.pool, `INSERT INTO calendar_blockers (source_id, uid_key, mailbox, event_id, start_at, end_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE mailbox = VALUES(mailbox), event_id = VALUES(event_id), start_at = VALUES(start_at), end_at = VALUES(end_at)`,
      [sourceId, busy.key, mailbox, event.id, sqlTime(busy.start), sqlTime(busy.end), sqlTime(this.clock())])
      result.created++
    }
    return budget
  }

  /** true if done, false if the event no longer exists at Microsoft. */
  private async ignoreMissing(call: Promise<Response>): Promise<boolean> {
    try {
      await call
      return true
    }
    catch (e) {
      if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) return false
      throw e
    }
  }
}

/** A calendar could not be read; the message is shown as it is. */
class ReadError extends Error {}
