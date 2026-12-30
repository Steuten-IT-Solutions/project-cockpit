import { isPhpArray, isPhpInt, phpEntries, phpList } from '../json'
import { utc } from '../time'

// Validates one status report of a company app (src/Status/StatusReport.php). Format 1 is
// unsigned, so anything may arrive: only known fields with expected shapes are kept.
// Formats 2 and 3 (Kompanie-App-Template docs/STATUSMELDUNGEN.md): only the fields that identify
// and protect a report are required (company, installation, kind, sent, nonce, key, the code of an
// event). Everything else is optional and taken as far as it can be read: an unreadable field or
// entry is dropped, never the whole report. App versions differ, and a field a newer version sends
// in another shape must not silence the installation ("Kein Lebenszeichen"). Only whitelisted
// shapes are stored, so texts (and with them personal data) still never get in.
// Signature, replay window and nonce are checked by the receiver.

/** Traffic-light levels of a check. */
export const LEVELS = ['ok', 'warn', 'error', 'off']
/** How background tasks are triggered: real cron, page views only, or WP-Cron. */
export const CRON_KINDS = ['real', 'pseudo', 'wp']
/** Error and event codes (fixed codes, never texts). */
const CODE = /^[A-Z0-9_]{1,40}$/
const MAX_CHECKS = 20
const MAX_ERRORS = 30
/** Causes of an error code: fixed parts and patterns, never texts. */
const CAUSE = /^[a-z][a-z0-9_]{0,63}$/
const MAX_CAUSES = 60
const MAX_FEATURES = 30
/**
 * Keys of features and usage areas. Underscores are allowed because the apps name some areas that way
 * (e.g. "work_duties" since Kompanie-App 0.14.0.9); with [a-z] only, every heartbeat of such an app was
 * refused as invalid and the cockpit reported "no sign of life".
 */
const AREA_KEY = /^[a-z][a-z0-9_]{0,31}$/
/** Size of installations.features (comma-separated keys). */
const FEATURES_LENGTH = 600
const INSTALLATION = /^[0-9a-f]{32}$/
const VERSION = /^\d{1,4}(\.\d{1,6}){2,3}$/
const MAX_USERS = 100000
/** Earliest timestamp taken from a report (2020-01-01); older values are dropped. */
const MIN_TIMESTAMP = 1577836800
/** Clock skew tolerated for timestamps in the future. */
const MAX_SKEW = 86400

/** A format 1 row (status_reports); booleans as 0/1 like the PHP cockpit stores them. */
export interface StatusRow {
  kompanie: string
  variant: string
  version: string
  php: string
  dbDriver: string
  updateOk: number | null
  updateAt: string | null
  updateTo: string | null
  updateCheckOk: number
  galleryOk: number | null
  galleryAt: string | null
  sentAt: string | null
}

export interface Usage { users: number, d1: number, d7: number, d30: number, areas: Record<string, number> }

export interface Format2 extends StatusRow {
  installation: string
  kind: 'heartbeat' | 'event'
  event: string | null
  checks: Record<string, string>
  errors: Record<string, number>
  details: Record<string, Record<string, number>>
  detail: string | null
  cronKind: string
  cronLast: string | null
  features: string[]
  maintenance: number
  testSystem: number
  sent: number
  nonce: string
  key: string | null
  usage: Usage | null
}

function companyPattern(org: string): RegExp {
  return new RegExp(`^${org.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}/[A-Za-z0-9_.-]{1,100}$`)
}

/** A Unix timestamp from the report as UTC DATETIME, or null if it is implausible. */
function time(value: unknown, now: number): string | null {
  if (!isPhpInt(value) || value < MIN_TIMESTAMP || value > now + MAX_SKEW) return null
  return utc(0, value * 1000)
}

function field(record: unknown, key: string): unknown {
  return isPhpArray(record) && !Array.isArray(record) ? record[key] : undefined
}

/** null if the report is not a valid format 1 report of the organisation. */
export function fromPayload(input: unknown, org: string, now: number): StatusRow | null {
  if (!isPhpArray(input) || Array.isArray(input) || input.format !== 1) return null
  const { kompanie, version, variant } = input
  if (typeof kompanie !== 'string' || !companyPattern(org).test(kompanie)
    || typeof version !== 'string' || !VERSION.test(version)
    || (variant !== 'wordpress' && variant !== 'standalone')) {
    return null
  }
  const php = input.php
  const database = input.database
  const update = isPhpArray(input.update) ? input.update : null
  const gallery = isPhpArray(input.gallery) ? input.gallery : null
  const updateTo = field(update, 'to')
  return {
    kompanie,
    variant,
    version,
    php: typeof php === 'string' && /^\d{1,2}\.\d{1,2}$/.test(php) ? php : '?',
    dbDriver: database === 'mysql' || database === 'sqlite' ? database : '?',
    updateOk: update === null ? null : (field(update, 'ok') === true ? 1 : 0),
    updateAt: update === null ? null : time(field(update, 'at'), now),
    updateTo: typeof updateTo === 'string' && /^[0-9.]{1,30}$/.test(updateTo) ? updateTo : null,
    updateCheckOk: input.updateCheckOk === true ? 1 : 0,
    galleryOk: gallery === null ? null : (field(gallery, 'ok') === true ? 1 : 0),
    galleryAt: gallery === null ? null : time(field(gallery, 'at'), now),
    sentAt: time(input.sent, now),
  }
}

/**
 * The first required field of a format 2 or 3 report that cannot be read ("format", "kompanie",
 * "installation", "nonce", "kind", "sent", "key", "event"), or null if all can. The receiver keeps
 * it with a refused report, so the cockpit can say what a new app version sends differently.
 */
export function missingField(input: unknown, org: string): string | null {
  if (!isPhpArray(input) || Array.isArray(input) || (input.format !== 2 && input.format !== 3)) return 'format'
  const { kompanie, installation, nonce, kind, sent } = input
  if (typeof kompanie !== 'string' || !companyPattern(org).test(kompanie)) return 'kompanie'
  if (typeof installation !== 'string' || !INSTALLATION.test(installation)) return 'installation'
  if (typeof nonce !== 'string' || !/^[0-9a-f]{16}$/.test(nonce)) return 'nonce'
  if (kind !== 'heartbeat' && kind !== 'event') return 'kind'
  if (!isPhpInt(sent)) return 'sent'
  // The secret of a new installation: a malformed one could not check any later signature.
  const key = input.key ?? null
  if (key !== null && (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))) return 'key'
  // An event without a readable code says nothing.
  if (kind === 'event' && (typeof input.event !== 'string' || !CODE.test(input.event))) return 'event'
  return null
}

/** The installation a decoded report claims to come from, if it names one in the right shape. */
export function claimedInstallation(input: unknown): string | null {
  const id = field(input, 'installation')
  return typeof id === 'string' && INSTALLATION.test(id) ? id : null
}

/** null if the report is not a format 2 or 3 report of the organisation that can be attributed and checked. */
export function fromFormat2(input: unknown, org: string, now: number): Format2 | null {
  if (missingField(input, org) !== null) return null
  const report = input as Record<string, unknown>
  const { installation, nonce, kind, sent } = report as { installation: string, nonce: string, kind: 'heartbeat' | 'event', sent: number }
  const key = (report.key ?? null) as string | null
  const event = kind === 'event' ? report.event as string : null
  // Fields shared with format 1, but unknown values become "?" instead of refusing the report.
  const { version, variant } = report
  const base = fromPayload({
    ...report,
    format: 1,
    version: typeof version === 'string' && VERSION.test(version) ? version : '0.0.0',
    variant: variant === 'wordpress' || variant === 'standalone' ? variant : 'standalone',
  }, org, now)!
  // Cause of the event, only if the app knows one; a heartbeat has none.
  const detail = kind === 'event' && typeof report.detail === 'string' && CAUSE.test(report.detail) ? report.detail : null
  // Usage figures only in a heartbeat; missing or unreadable means none, not zero.
  const usage = kind === 'heartbeat' && report.usage !== undefined && report.usage !== null ? usageFigures(report.usage) : null
  const cronKind = field(isPhpArray(report.cron) ? report.cron : {}, 'kind')
  return {
    ...base,
    version: typeof version === 'string' && VERSION.test(version) ? version : '?',
    variant: typeof variant === 'string' && /^[a-z]{1,20}$/.test(variant) ? variant : '?',
    installation,
    kind,
    event,
    checks: checkLevels(report.checks),
    errors: errorCounts(report.errors),
    details: causes(report.details),
    detail,
    // Unknown kinds of a later app version are kept as they are (shown by their name).
    cronKind: typeof cronKind === 'string' && /^[a-z]{1,10}$/.test(cronKind) ? cronKind : '?',
    cronLast: time(field(report.cron, 'last'), now),
    features: featureList(report.features),
    // Maintenance mode: true only, the reason is never sent.
    maintenance: report.maintenance === true ? 1 : 0,
    // Marked as a test system by its admin (since Kompanie-App 0.19); older apps do not send it.
    testSystem: report.test === true ? 1 : 0,
    sent,
    nonce,
    key,
    usage,
  }
}

function count(value: unknown): number | null {
  return isPhpInt(value) && value >= 0 && value <= MAX_USERS ? value : null
}

/** The entries of a JSON object, at most max of them; anything else has none. */
function entries(value: unknown, max: number): [string | number, unknown][] {
  if (!isPhpArray(value) || Array.isArray(value)) return []
  return phpEntries(value).slice(0, max)
}

/** null if the figures cannot be read or contradict each other; unreadable areas are dropped. */
function usageFigures(value: unknown): Usage | null {
  const active = field(value, 'active')
  const users = count(field(value, 'users'))
  const d1 = count(field(active, 'd1'))
  const d7 = count(field(active, 'd7'))
  const d30 = count(field(active, 'd30'))
  if (users === null || d1 === null || d7 === null || d30 === null || d1 > d7 || d7 > d30 || d30 > users) return null
  const areas: Record<string, number> = {}
  for (const [area, raw] of entries(field(value, 'areas'), MAX_FEATURES + 2)) {
    const people = count(raw)
    if (typeof area === 'string' && AREA_KEY.test(area) && people !== null) areas[area] = people
  }
  return { users, d1, d7, d30, areas }
}

function checkLevels(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, level] of entries(value, MAX_CHECKS)) {
    if (typeof key === 'string' && AREA_KEY.test(key) && typeof level === 'string' && LEVELS.includes(level)) out[key] = level
  }
  return out
}

function errorCounts(value: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [code, n] of entries(value, MAX_ERRORS)) {
    if (typeof code === 'string' && CODE.test(code) && isPhpInt(n) && n > 0 && n <= 1000000) out[code] = n
  }
  return out
}

function causes(value: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const [code, list] of entries(value, MAX_ERRORS)) {
    if (typeof code !== 'string' || !CODE.test(code)) continue
    for (const [cause, n] of entries(list, MAX_CAUSES)) {
      if (typeof cause === 'string' && CAUSE.test(cause) && isPhpInt(n) && n > 0 && n <= 1000000) (out[code] ??= {})[cause] = n
    }
  }
  return out
}

/** Readable feature keys, as many as fit into the column (comma-separated, FEATURES_LENGTH). */
function featureList(value: unknown): string[] {
  const out: string[] = []
  let length = -1
  for (const feature of (phpList(value) ?? []).slice(0, MAX_FEATURES)) {
    if (typeof feature !== 'string' || !AREA_KEY.test(feature) || out.includes(feature)) continue
    if (length + 1 + feature.length > FEATURES_LENGTH) break
    length += 1 + feature.length
    out.push(feature)
  }
  return out
}
