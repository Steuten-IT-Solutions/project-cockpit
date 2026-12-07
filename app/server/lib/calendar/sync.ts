import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import type { CalendarSettings, CalendarSourceInfo } from '#shared/types/calendar'
import type { Crypto } from '../crypto'
import { exec, one, rows } from '../erp/sql'
import { type GraphClient, GraphError } from '../graph/client'
import { graphProblem, type MicrosoftGraph } from '../graph/microsoft'
import { isActive } from '../auth'
import { withLock } from '../lock'
import { cut } from '../text'
import { type BusyTime, busyTimes, IcsError } from './ics'
import { tokenHash } from './feed'

// Calendar sync: reads the other calendars (private Google calendar, the employer's Outlook
// calendar) by their secret iCal address and keeps one "busy" blocker per appointment in a
// Microsoft 365 calendar. Microsoft Bookings counts busy times of its staff's calendars, so
// these appointments can no longer be booked over; colleagues see "busy" in the scheduling view.
//
// A blocker is titled "Blocker: Privat"; its text carries the title and description of the
// appointment it stands for. It is marked private, so only the owner sees that text (colleagues
// and Bookings see "busy"). The cockpit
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
export const MARKER = 'String {5b7e2c1a-93d4-4f0e-8a61-2c9f4d7b3e15} Name CockpitBlocker'

export type { CalendarSettings, CalendarSourceInfo }

/** A blocker the cockpit made, as remembered in calendar_blockers. */
export interface Blocker {
  id: number
  sourceId: number
  key: string
  /** Series key of the appointment (see BusyTime.series); null for single ones and blockers from before it was stored. */
  series: string | null
  mailbox: string
  eventId: string
  start: number
  end: number
  /** contentHash() of the text it was written with; null for blockers from before the text existed. */
  hash: string | null
}

/** A busy time with the hash of the blocker text it should get. */
export type Wanted = BusyTime & { hash: string }

export interface Plan {
  create: Wanted[]
  /** Moved, or its text changed: both are one PATCH. */
  move: { blocker: Blocker, busy: Wanted }[]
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
export function plan(desired: Wanted[], existing: Blocker[], mailbox: string, now: number, present: Set<string> | null = null): Plan {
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
    if (busy.start !== blocker.start || busy.end !== blocker.end || busy.hash !== blocker.hash) result.move.push({ blocker, busy })
  }
  for (const busy of desired) {
    if (!kept.has(busy.key)) result.create.push(busy)
  }
  return result
}

/** Subject and text of a blocker, from the calendar's name and the appointment. */
export function blockerText(name: string, busy: BusyTime): { subject: string, body: string } {
  const lines: string[] = []
  if (busy.title !== '') lines.push(`Termin: ${busy.title}`)
  if (busy.description !== '') lines.push('', busy.description)
  if (lines.length > 0) lines.push('', '—')
  lines.push(`Vom Cockpit eingetragen, weil im Kalender „${name}“ ein Termin steht. Änderungen hier werden beim nächsten Abgleich überschrieben.`)
  return { subject: `Blocker: ${name}`, body: lines.join('\n') }
}

/** Fingerprint of a blocker's text: a renamed calendar or a changed title/description updates the blocker. */
export function contentHash(name: string, busy: BusyTime): string {
  const { subject, body } = blockerText(name, busy)
  return createHash('sha256').update(`${subject}\n${body}`).digest('hex')
}

/**
 * Second key of a hidden single appointment: its time. Some calendars (e.g. ones published by
 * Exchange with "busy" only) can give an appointment a new UID on every download, so its key
 * changes and the hidden appointment would come back; the time stays the same.
 */
export function slotKey(start: number, end: number): string {
  return createHash('sha256').update(`slot\n${start}\n${end}`).digest('hex')
}

/** Kinds of rows in calendar_hidden (column whole_series). */
const HIDDEN_ONE = 0
const HIDDEN_SERIES = 1
const HIDDEN_SLOT = 2

/** Whether an appointment was removed by hand (by its key, its series or its time). */
export function isHidden(skip: Set<string>, b: BusyTime): boolean {
  return skip.has(b.key) || (b.series !== null && skip.has(b.series)) || (b.series === null && skip.has(slotKey(b.start, b.end)))
}

/** The calendar address of a feed token. */
export function feedUrl(origin: string, token: string): string {
  return `${origin}/api/calendar-feed/${token}.ics`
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

  /** The user's own sync as shown on "Mein Kalender". */
  /** @param origin the cockpit's public address, e.g. https://intern.steuten-it-solutions.de, for the calendar address */
  async settings(userId: number, origin = ''): Promise<CalendarSettings> {
    const row = await one<{ email: string | null, enabled: number | null, lastError: string | null }>(this.pool,
      `SELECT u.email, c.enabled, c.last_error AS lastError FROM users u LEFT JOIN calendar_users c ON c.user_id = u.id WHERE u.id = ?`, [userId])
    const now = sqlTime(this.clock())
    const sources = await rows<{ id: number, name: string, url: string, enabled: number, lastSyncAt: string | null, lastError: string | null, lastCount: number | null, blockers: number, hidden: number }>(this.pool,
      `SELECT s.id, s.name, s.url, s.enabled, s.last_sync_at AS lastSyncAt, s.last_error AS lastError, s.last_count AS lastCount,
        (SELECT COUNT(*) FROM calendar_blockers b WHERE b.source_id = s.id AND b.end_at > ?) AS blockers,
        (SELECT COUNT(*) FROM calendar_hidden h WHERE h.source_id = s.id AND h.whole_series <> ${HIDDEN_SLOT}) AS hidden
       FROM calendar_sources s WHERE s.user_id = ? ORDER BY s.name, s.id`, [now, userId])
    const token = await this.feedToken(userId)
    return {
      feedUrl: token === null ? null : feedUrl(origin, token),
      mailbox: row?.email ?? null,
      enabled: Boolean(row?.enabled),
      lastError: row?.lastError ?? null,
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
        hidden: Number(s.hidden),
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

  /** The user's own address and which of its events are blockers (event id → calendar name; which of them belong to a series), for the calendar view. */
  async viewContext(userId: number): Promise<{ mailbox: string | null, blockers: Map<string, string>, series: Set<string> }> {
    const user = await one<{ email: string | null }>(this.pool, 'SELECT email FROM users WHERE id = ?', [userId])
    const list = await rows<{ eventId: string, name: string, series: string | null }>(this.pool,
      `SELECT b.event_id AS eventId, s.name, b.series_key AS series FROM calendar_blockers b JOIN calendar_sources s ON s.id = b.source_id
       WHERE s.user_id = ? AND b.mailbox = ?`, [userId, user?.email ?? ''])
    return {
      mailbox: user?.email || null,
      blockers: new Map(list.map(b => [b.eventId, b.name])),
      // Blockers that stand for an appointment of a series (can be hidden with the whole series).
      series: new Set(list.filter(b => b.series !== null).map(b => b.eventId)),
    }
  }

  /** A Graph client of the cockpit's app, or null while Microsoft 365 is not set up. */
  client(): Promise<GraphClient | null> {
    return this.graph.client()
  }

  async setEnabled(userId: number, enabled: boolean, now: string): Promise<void> {
    await exec(this.pool, `INSERT INTO calendar_users (user_id, enabled, updated_at) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), last_error = IF(VALUES(enabled) = 1, last_error, NULL), updated_at = VALUES(updated_at)`,
    [userId, enabled ? 1 : 0, now])
  }

  async addSource(userId: number, name: string, url: string, now: string): Promise<number> {
    const result = await exec(this.pool, 'INSERT INTO calendar_sources (user_id, name, url, enabled, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
      [userId, name, this.crypto.encrypt(url), now, now])
    return result.insertId
  }

  /** Changes name and switch of one of the user's calendars; a new address only when one is given (the old one is never shown). */
  async updateSource(userId: number, id: number, name: string, url: string | null, enabled: boolean, now: string): Promise<boolean> {
    const result = url === null
      ? await exec(this.pool, 'UPDATE calendar_sources SET name = ?, enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?', [name, enabled ? 1 : 0, now, id, userId])
      : await exec(this.pool, 'UPDATE calendar_sources SET name = ?, url = ?, enabled = ?, last_error = NULL, updated_at = ? WHERE id = ? AND user_id = ?',
          [name, this.crypto.encrypt(url), enabled ? 1 : 0, now, id, userId])
    return result.affectedRows > 0
  }

  /** Forgets one of the user's calendars; its blockers are removed at Microsoft by the next sync (they then belong to no calendar). */
  async deleteSource(userId: number, id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM calendar_sources WHERE id = ? AND user_id = ?', [id, userId])).affectedRows > 0
  }

  /**
   * One sync under its own lock: all users, or only one ("Jetzt abgleichen").
   * null if another one is running, 'off' if there was nothing to do.
   */
  run(onlyUser: number | null = null): Promise<SyncResult | 'off' | null> {
    return withLock(this.pool, LOCK, () => this.sync(onlyUser))
  }

  private async sync(onlyUser: number | null): Promise<SyncResult | 'off'> {
    const now = this.clock()
    // Every user with calendars; their blockers go into the calendar of their own address.
    // A disabled user, one switched off or without an address gets no blockers (existing ones are removed).
    const users = await rows<{ id: number, username: string, email: string | null, enabled: number | null, passwordHash: string, disabledAt: string | null }>(this.pool,
      `SELECT u.id, u.username, u.email, c.enabled, u.password_hash AS passwordHash, u.disabled_at AS disabledAt
       FROM users u LEFT JOIN calendar_users c ON c.user_id = u.id
       WHERE (EXISTS (SELECT 1 FROM calendar_sources s WHERE s.user_id = u.id) OR c.user_id IS NOT NULL) ${onlyUser === null ? '' : 'AND u.id = ?'}
       ORDER BY u.id`, onlyUser === null ? [] : [onlyUser])
    const sources = await rows<{ id: number, userId: number, name: string, url: string, enabled: number }>(this.pool,
      'SELECT id, user_id AS userId, name, url, enabled FROM calendar_sources ORDER BY id')
    // Hidden single appointments that are over are no longer needed.
    await exec(this.pool, 'DELETE FROM calendar_hidden WHERE end_at IS NOT NULL AND end_at <= ?', [sqlTime(now)])
    const blockers = await this.blockers()
    const bySource = new Map<number, Blocker[]>()
    for (const b of blockers) bySource.set(b.sourceId, [...(bySource.get(b.sourceId) ?? []), b])
    const isOn = (u: typeof users[number]) => Boolean(u.enabled) && u.email !== null && u.email !== '' && isActive(u)
    // Blockers of calendars deleted in the meantime (only cleaned up in a run for everyone).
    const known = new Set(sources.map(s => s.id))
    const orphans = onlyUser === null ? [...bySource.entries()].filter(([id, list]) => !known.has(id) && list.some(b => b.end > now)) : []
    const work = users.filter(u => isOn(u) || sources.some(s => s.userId === u.id && (bySource.get(s.id) ?? []).some(b => b.end > now)))

    if (work.length === 0 && orphans.length === 0) {
      await exec(this.pool, 'DELETE FROM calendar_blockers WHERE end_at <= ?', [sqlTime(now)])
      return 'off'
    }
    const client = await this.graph.client()
    if (client === null) throw new Error('Microsoft 365 ist nicht eingerichtet (ERP → Einstellungen → Microsoft 365).')

    const result: SyncResult = { created: 0, moved: 0, removed: 0, failed: [], more: false }
    const budget = { left: WRITES_PER_RUN }
    try {
      for (const user of work) {
        const on = isOn(user)
        const mailbox = user.email ?? ''
        // One user's problem with Microsoft (e.g. the mailbox not yet allowed for the app) does not stop the others.
        try {
          const present = on ? await this.present(client, mailbox, now) : null
          for (const source of sources.filter(s => s.userId === user.id)) {
            let desired: Wanted[] = []
            if (on && source.enabled) {
              try {
                const busy = await this.read(this.crypto.decrypt(source.url), now)
                // Appointments the user removed by hand (alone or with their series) get no blocker.
                // Read again after the download, so one removed while this sync runs stays away too.
                const skip = await this.hidden(source.id)
                desired = busy.filter(b => !isHidden(skip, b))
                  .map(b => ({ ...b, hash: contentHash(source.name, b) }))
              }
              catch (e) {
                const reason = e instanceof IcsError || e instanceof ReadError ? e.message : `Kalender nicht lesbar: ${(e as Error).message}`
                result.failed.push(`${source.name}: ${reason}`)
                await exec(this.pool, 'UPDATE calendar_sources SET last_error = ? WHERE id = ?', [cut(reason, 500), source.id])
                continue // keep its blockers as they are
              }
            }
            await this.rememberSeries(desired, bySource.get(source.id) ?? [])
            await this.apply(client, source.name, source.id, plan(desired, bySource.get(source.id) ?? [], mailbox, now, present), mailbox, budget, result)
            await exec(this.pool, 'UPDATE calendar_sources SET last_sync_at = ?, last_error = NULL, last_count = ? WHERE id = ?',
              [sqlTime(now), on && source.enabled ? desired.length : null, source.id])
          }
          await exec(this.pool, 'UPDATE calendar_users SET last_error = NULL WHERE user_id = ?', [user.id])
        }
        catch (e) {
          if (!(e instanceof GraphError)) throw e
          const reason = graphProblem(e)
          result.failed.push(`${user.username}: ${reason}`)
          await exec(this.pool, 'UPDATE calendar_users SET last_error = ? WHERE user_id = ?', [cut(reason, 500), user.id])
        }
      }
      for (const [sourceId, list] of orphans) await this.apply(client, '', sourceId, plan([], list, '', now), '', budget, result)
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

  /** Keys of the appointments removed by hand in one calendar. */
  private async hidden(sourceId: number): Promise<Set<string>> {
    const list = await rows<{ key: string }>(this.pool, 'SELECT ignore_key AS `key` FROM calendar_hidden WHERE source_id = ?', [sourceId])
    return new Set(list.map(h => h.key))
  }

  /** Blockers made before the series key was stored learn it (database only, nothing at Microsoft). */
  private async rememberSeries(desired: BusyTime[], existing: Blocker[]): Promise<void> {
    const byKey = new Map(desired.map(b => [b.key, b.series]))
    for (const blocker of existing) {
      const series = byKey.get(blocker.key)
      if (series !== undefined && series !== blocker.series) {
        await exec(this.pool, 'UPDATE calendar_blockers SET series_key = ? WHERE id = ?', [series, blocker.id])
        blocker.series = series
      }
    }
  }

  /**
   * Removes one of the user's blockers by hand and remembers it, so the sync does not make it
   * again: only this appointment, or (wholeSeries) every appointment of its series. The other
   * blockers of the series are removed by the sync that follows.
   * @returns 'unknown' if it is not one of the user's blockers, 'no-series' if it stands for a single appointment
   */
  async hide(userId: number, eventId: string, wholeSeries: boolean): Promise<'hidden' | 'unknown' | 'no-series'> {
    const blocker = await one<{ id: number, sourceId: number, key: string, series: string | null, mailbox: string, startAt: string, endAt: string }>(this.pool,
      `SELECT b.id, b.source_id AS sourceId, b.uid_key AS \`key\`, b.series_key AS series, b.mailbox, b.start_at AS startAt, b.end_at AS endAt
       FROM calendar_blockers b JOIN calendar_sources s ON s.id = b.source_id WHERE s.user_id = ? AND b.event_id = ?`, [userId, eventId])
    if (blocker === null) return 'unknown'
    if (wholeSeries && blocker.series === null) return 'no-series'
    const created = sqlTime(this.clock())
    const insert = 'INSERT IGNORE INTO calendar_hidden (source_id, ignore_key, whole_series, end_at, created_at) VALUES (?, ?, ?, ?, ?)'
    if (wholeSeries) await exec(this.pool, insert, [blocker.sourceId, blocker.series, HIDDEN_SERIES, null, created])
    else {
      await exec(this.pool, insert, [blocker.sourceId, blocker.key, HIDDEN_ONE, blocker.endAt, created])
      // A single appointment is also remembered by its time (see slotKey).
      if (blocker.series === null) {
        await exec(this.pool, insert, [blocker.sourceId, slotKey(fromSql(blocker.startAt), fromSql(blocker.endAt)), HIDDEN_SLOT, blocker.endAt, created])
      }
    }
    const client = await this.graph.client()
    if (client !== null) {
      await this.ignoreMissing(client.call('DELETE', `/users/${encodeURIComponent(blocker.mailbox)}/events/${encodeURIComponent(eventId)}`))
    }
    await exec(this.pool, 'DELETE FROM calendar_blockers WHERE id = ?', [blocker.id])
    return 'hidden'
  }

  /** The token of the user's calendar address (feed), or null when there is none. */
  async feedToken(userId: number): Promise<string | null> {
    const row = await one<{ enc: string | null }>(this.pool, 'SELECT feed_token_enc AS enc FROM calendar_users WHERE user_id = ?', [userId])
    if (row?.enc == null) return null
    try {
      return this.crypto.decrypt(row.enc)
    }
    catch {
      return null
    }
  }

  /** Makes a new calendar address for the user; an old one stops working at once. */
  async newFeed(userId: number, now: string): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    await exec(this.pool, `INSERT INTO calendar_users (user_id, enabled, feed_token_hash, feed_token_enc, updated_at) VALUES (?, 0, ?, ?, ?)
      ON DUPLICATE KEY UPDATE feed_token_hash = VALUES(feed_token_hash), feed_token_enc = VALUES(feed_token_enc), updated_at = VALUES(updated_at)`,
    [userId, tokenHash(token), this.crypto.encrypt(token), now])
    return token
  }

  async removeFeed(userId: number, now: string): Promise<void> {
    await exec(this.pool, 'UPDATE calendar_users SET feed_token_hash = NULL, feed_token_enc = NULL, updated_at = ? WHERE user_id = ?', [now, userId])
  }

  /** The active user a calendar address belongs to, or null (unknown token, disabled user). */
  async feedOwner(token: string): Promise<number | null> {
    const row = await one<{ id: number, passwordHash: string, disabledAt: string | null }>(this.pool,
      `SELECT u.id, u.password_hash AS passwordHash, u.disabled_at AS disabledAt FROM calendar_users c JOIN users u ON u.id = c.user_id
       WHERE c.feed_token_hash = ?`, [tokenHash(token)])
    return row !== null && isActive(row) ? row.id : null
  }

  /** Shows all hidden appointments of one of the user's calendars again (from the next sync on). */
  async unhide(userId: number, sourceId: number): Promise<number> {
    // The time rows belong to a hidden appointment and are not counted on their own.
    const counted = await one<{ n: number }>(this.pool,
      `SELECT COUNT(*) AS n FROM calendar_hidden h JOIN calendar_sources s ON s.id = h.source_id WHERE s.user_id = ? AND h.source_id = ? AND h.whole_series = ${HIDDEN_SLOT}`, [userId, sourceId])
    const slots = Number(counted?.n ?? 0)
    const result = await exec(this.pool,
      'DELETE h FROM calendar_hidden h JOIN calendar_sources s ON s.id = h.source_id WHERE s.user_id = ? AND h.source_id = ?', [userId, sourceId])
    return result.affectedRows - slots
  }

  private async blockers(): Promise<Blocker[]> {
    const list = await rows<{ id: number, sourceId: number, key: string, series: string | null, mailbox: string, eventId: string, startAt: string, endAt: string, hash: string | null }>(this.pool,
      `SELECT id, source_id AS sourceId, uid_key AS \`key\`, series_key AS series, mailbox, event_id AS eventId, start_at AS startAt, end_at AS endAt, content_hash AS hash
       FROM calendar_blockers ORDER BY id`)
    return list.map(b => ({ id: b.id, sourceId: b.sourceId, key: b.key, series: b.series, mailbox: b.mailbox, eventId: b.eventId, start: fromSql(b.startAt), end: fromSql(b.endAt), hash: b.hash }))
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

  /** Carries out a plan at Microsoft as far as the budget of this run goes. */
  private async apply(client: GraphClient, name: string, sourceId: number, p: Plan, mailbox: string, budget: { left: number }, result: SyncResult): Promise<void> {
    if (p.forget.length > 0) await exec(this.pool, `DELETE FROM calendar_blockers WHERE id IN (${p.forget.map(() => '?').join(',')})`, p.forget.map(b => b.id))
    for (const blocker of p.remove) {
      if (budget.left <= 0) {
        result.more = true
        return
      }
      budget.left--
      await this.ignoreMissing(client.call('DELETE', `/users/${encodeURIComponent(blocker.mailbox)}/events/${encodeURIComponent(blocker.eventId)}`))
      await exec(this.pool, 'DELETE FROM calendar_blockers WHERE id = ?', [blocker.id])
      result.removed++
    }
    for (const { blocker, busy } of p.move) {
      if (budget.left <= 0) {
        result.more = true
        return
      }
      budget.left--
      const moved = await this.ignoreMissing(client.call('PATCH', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(blocker.eventId)}`,
        { json: { ...this.content(name, busy), start: graphTime(busy.start), end: graphTime(busy.end) } }))
      if (moved) {
        await exec(this.pool, 'UPDATE calendar_blockers SET start_at = ?, end_at = ?, content_hash = ? WHERE id = ?', [sqlTime(busy.start), sqlTime(busy.end), busy.hash, blocker.id])
        result.moved++
      }
      else {
        // Deleted by hand in Outlook: make it again (the appointment still exists).
        await exec(this.pool, 'DELETE FROM calendar_blockers WHERE id = ?', [blocker.id])
        p.create.push(busy)
      }
    }
    for (const busy of p.create) {
      if (budget.left <= 0) {
        result.more = true
        return
      }
      budget.left--
      const event = await client.json<{ id: string }>('POST', `/users/${encodeURIComponent(mailbox)}/events`, { json: {
        ...this.content(name, busy),
        start: graphTime(busy.start),
        end: graphTime(busy.end),
        showAs: 'busy',
        sensitivity: 'private',
        isReminderOn: false,
        responseRequested: false,
        allowNewTimeProposals: false,
        singleValueExtendedProperties: [{ id: MARKER, value: busy.key }],
      } })
      await exec(this.pool, `INSERT INTO calendar_blockers (source_id, uid_key, series_key, mailbox, event_id, start_at, end_at, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE series_key = VALUES(series_key), mailbox = VALUES(mailbox), event_id = VALUES(event_id), start_at = VALUES(start_at), end_at = VALUES(end_at), content_hash = VALUES(content_hash)`,
      [sourceId, busy.key, busy.series, mailbox, event.id, sqlTime(busy.start), sqlTime(busy.end), busy.hash, sqlTime(this.clock())])
      result.created++
    }
  }

  /** Subject and text for Graph. */
  private content(name: string, busy: BusyTime): { subject: string, body: { contentType: 'text', content: string } } {
    const { subject, body } = blockerText(name, busy)
    return { subject, body: { contentType: 'text', content: body } }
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
