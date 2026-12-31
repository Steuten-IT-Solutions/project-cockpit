import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Crypto } from '../crypto'
import { JsonError, phpJsonDecode } from '../json'
import { type ContractState, unlimited } from '#shared/lib/maintenance'
import { utc } from '../time'
import { claimedInstallation, type Format2, fromFormat2, fromPayload, missingField, type StatusRow } from './report'

// Accepts status reports at POST / of the status subdomain (src/Status/Receiver.php).
//
// Format 1 (daily, unsigned; until all installations are updated): 2000 stored rows; rows
// without a new report for 60 days are removed.
//
// Formats 2 and 3: hourly heartbeats and events, signed with HMAC-SHA256 (header
// X-Kompanie-Signature) and a secret per installation. The secret is learned from the first
// report of an unknown installation (field "key", trust on first use) and stored encrypted;
// later reports must carry a valid signature, and a "key" never replaces it. "sent" must lie
// within REPLAY_WINDOW of the receiver's clock and "nonce" must be new.
//
// Both: at most MAX_BODY per report and 2000 reports per hour in total. The database is only
// opened once a report passed validation, so junk requests never touch it. Exception: a format 2
// report that names an installation in the right shape but is refused anyway (unreadable required
// field, clock outside the window, wrong signature) is counted and noted for that installation,
// so the cockpit can warn "Meldung abgelehnt" at once (installations.rejected_at).

export const MAX_BODY = 16384
export const MAX_PER_HOUR = 2000
export const MAX_ROWS = 2000
export const KEEP_DAYS = 60
export const MAX_INSTALLATIONS = 2000
export const REPLAY_WINDOW = 600

/** headers: extra response headers, e.g. the signature of the answer to a signed report. */
export interface Answer { status: number, body: Record<string, unknown>, headers?: Record<string, string> }

export function json(status: number, body: Record<string, unknown>): Answer {
  return { status, body }
}

/** Signature header value: "sha256=" and the hex HMAC-SHA256 keyed with the secret's hex text. */
export function sign(body: Buffer | string, secretHex: string): string {
  return `sha256=${createHmac('sha256', secretHex).update(body).digest('hex')}`
}

/** Constant-time comparison like PHP's hash_equals(). */
export function hashEquals(known: string, given: string): boolean {
  const a = Buffer.from(known)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 'YYYYMMDDHH' in UTC, like gmdate('YmdH'). */
export function hourBucket(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 13).replace(/[-T]/g, '')
}

export interface FormatOneStore {
  countInHour(hour: string, dayAgo: string): Promise<number>
  pruneBefore(cutoff: string): Promise<void>
  exists(kompanie: string, variant: string): Promise<boolean>
  count(): Promise<number>
  save(row: StatusRow, receivedAt: string): Promise<void>
}

export interface InstallationStore {
  find(id: string): Promise<{ kompanie: string, variant: string, secretEnc: string } | null>
  count(): Promise<number>
  companyKnown(kompanie: string): Promise<boolean>
  countInHour(hour: string, dayAgo: string): Promise<number>
  claimNonce(installation: string, nonce: string, now: string): Promise<boolean>
  register(report: Format2, secretEnc: string, now: string): Promise<boolean>
  record(report: Format2, now: string): Promise<void>
  /**
   * Notes that a report of this installation was refused and why; nothing happens for an unknown id.
   * The cockpit warns until a later report is accepted (installations.rejected_at, migration 0035).
   */
  rejected(installation: string, code: string, now: string): Promise<void>
  /** The maintenance contract of the company (owner/name) in the ERP, null if it has none. */
  contract(kompanie: string): Promise<ContractState | null>
}

/**
 * The maintenance contract as the app receives it in the answer to a signed report. Amounts
 * in cents, dates YYYY-MM-DD (Europe/Berlin calendar days). renewal null: it is not renewed
 * and maintenance ends after "until".
 */
export function contractAnswer(c: ContractState): Record<string, unknown> {
  return {
    until: c.until,
    renewal: c.renewal === null ? null : { date: c.renewal.date, months: c.renewal.months, amountCents: c.renewal.amountCents, currency: 'EUR' },
  }
}

export class Receiver {
  constructor(
    private readonly reports: () => FormatOneStore,
    private readonly org: string,
    private readonly installations: () => InstallationStore,
    private readonly crypto: Crypto,
  ) {}

  async handle(method: string, path: string, body: Buffer, now: number, signature = ''): Promise<Answer> {
    if (method !== 'POST' || path !== '/') return json(404, { error: 'not found' })
    if (body.length > MAX_BODY) return json(413, { error: 'too large' })
    let payload: unknown
    try {
      payload = phpJsonDecode(body, 8)
    }
    catch (e) {
      if (e instanceof JsonError) return json(400, { error: 'invalid' })
      throw e
    }
    // Format 3 is format 2 with usage figures.
    const format = typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? (payload as Record<string, unknown>).format : null
    if (format === 2 || format === 3) return this.format2(payload, body, signature, now)

    const row = fromPayload(payload, this.org, now)
    if (row === null) return json(400, { error: 'invalid' })
    const store = this.reports()
    if (await store.countInHour(hourBucket(now), hourBucket(now - 86400)) > MAX_PER_HOUR) {
      return json(429, { error: 'too many reports' })
    }
    // Prune first, then count: a full table frees up once old rows expire.
    await store.pruneBefore(utc(-KEEP_DAYS * 86400, now * 1000))
    if (!(await store.exists(row.kompanie, row.variant)) && await store.count() >= MAX_ROWS) {
      return json(507, { error: 'full' })
    }
    await store.save(row, utc(0, now * 1000))
    return json(200, { ok: true })
  }

  private async format2(payload: unknown, body: Buffer, signature: string, now: number): Promise<Answer> {
    const report = fromFormat2(payload, this.org, now)
    if (report === null) {
      return this.refuse(claimedInstallation(payload), `invalid:${missingField(payload, this.org)}`, json(400, { error: 'invalid', code: 'invalid' }), now)
    }
    if (Math.abs(report.sent - now) > REPLAY_WINDOW) {
      // Most likely the clock of the app's server is wrong.
      return this.refuse(report.installation, 'clock', json(409, { error: 'outside the time window', code: 'replay' }), now)
    }

    const store = this.installations()
    // Counted before any other database work, rejected attempts included.
    if (await store.countInHour(hourBucket(now), hourBucket(now - 86400)) > MAX_PER_HOUR) {
      return json(429, { error: 'too many reports', code: 'rate_limited' })
    }
    const at = utc(0, now * 1000)
    let known = await store.find(report.installation)
    if (known === null) {
      if (report.key === null) return json(409, { error: 'unknown installation', code: 'unknown_installation' })
      if (!hashEquals(sign(body, report.key), signature)) return json(401, { error: 'bad signature', code: 'bad_signature' })
      // Only companies with a repository of ours or an update key: otherwise anyone could register installations.
      if (!(await store.companyKnown(report.kompanie))) return json(403, { error: 'unknown company', code: 'unknown_company' })
      if (await store.count() >= MAX_INSTALLATIONS) return json(507, { error: 'full', code: 'full' })
      if (!(await store.register(report, this.crypto.encrypt(report.key), at))) {
        // Registered by a parallel first report: its secret decides.
        known = await store.find(report.installation)
      }
    }
    // The stored secret decides; a "key" in the report never replaces it.
    if (known !== null && !hashEquals(sign(body, this.crypto.decrypt(known.secretEnc)), signature)) {
      await store.rejected(report.installation, 'signature', at)
      return json(401, { error: 'bad signature', code: 'bad_signature' })
    }
    if (!(await store.claimNonce(report.installation, report.nonce, at))) {
      return json(409, { error: 'report seen before', code: 'replay' })
    }
    await store.record(report, at)
    return this.accepted(store, report, known === null ? report.key! : this.crypto.decrypt(known.secretEnc))
  }

  /**
   * Answers a refused report. If it names an installation, the refusal is noted for the cockpit's
   * warning, after the hourly limit (so junk cannot write without limit; an unknown id writes nothing).
   * A nonce seen before is not noted: that is a replay or a retried request, not a broken app.
   */
  private async refuse(installation: string | null, code: string, answer: Answer, now: number): Promise<Answer> {
    if (installation === null) return answer
    const store = this.installations()
    if (await store.countInHour(hourBucket(now), hourBucket(now - 86400)) > MAX_PER_HOUR) {
      return json(429, { error: 'too many reports', code: 'rate_limited' })
    }
    await store.rejected(installation, code, utc(0, now * 1000))
    return answer
  }

  /**
   * 201 with the company's maintenance contract, so the app can show its admins when
   * maintenance renews and for how much. The answer is signed like the report (header
   * X-Cockpit-Signature, HMAC-SHA256 with the installation's secret over the body) and
   * repeats the report's nonce, so the app only trusts an answer to its own report. Only
   * this installation can check it, so the amount never becomes public. maintenance null:
   * no contract in the ERP, or a free one without end: the app then shows "unbefristet"
   * from the update list (its answer format only knows dates); missing: unknown right now
   * (the app keeps what it had).
   */
  private async accepted(store: InstallationStore, report: Format2, secretHex: string): Promise<Answer> {
    const body: Record<string, unknown> = { ok: true, nonce: report.nonce }
    try {
      const contract = await store.contract(report.kompanie)
      body.maintenance = contract === null || unlimited(contract) ? null : contractAnswer(contract)
    }
    catch (e) {
      // The report is stored; a failing ERP lookup must not make the app send it again.
      console.error('[cockpit receiver] maintenance contract:', e)
    }
    return { status: 201, body, headers: { 'X-Cockpit-Signature': sign(JSON.stringify(body), secretHex) } }
  }
}
