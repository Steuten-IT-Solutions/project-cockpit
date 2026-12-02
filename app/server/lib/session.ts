import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import type { Database } from './db'
import { webSessions } from '../database/schema'
import { utc, utcSeconds } from './time'

/** What a session remembers between requests. */
export interface SessionData {
  csrf: string
  /** Password accepted, second factor still missing. */
  pendingUser?: number
  pendingAt?: number
  /** "Stay logged in on this device" was ticked with the password; applies once the code is right. */
  pendingRemember?: boolean
  /** Page to open after the login, e.g. the consent page of an MCP client (server/api/oauth). */
  returnTo?: string
  /** One-time message for the next page. */
  flash?: string
  /** First account being set up: name, password hash and the encrypted TOTP secret. */
  setup?: { username: string, passwordHash: string, secretEnc: string }
  /** Invitation being accepted (server/api/invite): password hash and encrypted TOTP secret. */
  invite?: { invitationId: number, userId: number, passwordHash: string, secretEnc: string }
}

export interface SessionOptions {
  idleTimeout: number
  absoluteTimeout: number
  /** Timeouts of a session the user chose to stay logged in with ("remember"). */
  rememberIdleTimeout: number
  rememberAbsoluteTimeout: number
}

/**
 * Idle timeout of a session nobody is logged in with (also during login or setup). Such sessions exist
 * for every visitor of the login page, bots included; a short life keeps the table small.
 */
export const ANONYMOUS_IDLE_SECONDS = 30 * 60

/**
 * Server-side session, stored in web_sessions. The cookie holds a random token;
 * the table holds only its SHA-256, so logging out or expiring really ends it.
 *
 * Two kinds of logged-in sessions: a normal one (short timeouts, a cookie the browser drops
 * when it is closed) and a remembered one ("Auf diesem Gerät angemeldet bleiben" at the login:
 * longer timeouts and a cookie with an expiry, so an installed app stays logged in after a
 * restart). Both timeouts are always checked here on the server; the cookie's expiry only
 * decides how long the browser keeps it.
 *
 * A new session is stored only once it is needed: when its CSRF token is handed to a page
 * or something is saved in it. Requests without a cookie that need neither (a bot asking
 * for /api/... or a missing file) leave no row behind and get no cookie.
 */
export class Session {
  private dirty = false
  /** The CSRF token was read for an answer, so the session must outlive this request. */
  private needed = false

  private constructor(
    private readonly db: Database,
    private readonly options: SessionOptions,
    private tokenValue: string,
    public userId: number | null,
    private rememberValue: boolean,
    public data: SessionData,
    private createdAt: string,
    /** Whether the row exists in web_sessions. */
    private stored: boolean,
  ) {}

  /** The token for the cookie. Changes on regenerate(). */
  get token(): string {
    return this.tokenValue
  }

  /** Whether this is a remembered session (longer timeouts, persistent cookie). */
  get remember(): boolean {
    return this.rememberValue
  }

  /**
   * Seconds the browser should keep the cookie: until the idle timeout, but never past the
   * absolute timeout. null for a normal session, whose cookie ends with the browser.
   */
  get cookieMaxAge(): number | null {
    if (!this.rememberValue || this.userId === null) {
      return null
    }
    const { idle, absolute } = timeouts(this.options, this.userId, true)
    const age = Math.floor(Date.now() / 1000) - utcSeconds(this.createdAt)
    return Math.max(0, Math.min(idle, absolute - age))
  }

  /**
   * When a remembered session ends at the latest (UTC, as stored), shown under "Mehr" so the user
   * can see that "angemeldet bleiben" is on. null for a normal session.
   */
  get rememberUntil(): string | null {
    if (!this.rememberValue || this.userId === null) {
      return null
    }
    const { absolute } = timeouts(this.options, this.userId, true)
    return utc(0, (utcSeconds(this.createdAt) + absolute) * 1000)
  }

  /** Whether the visitor must get (or keep) the cookie: false for a new session that was never needed. */
  get isStored(): boolean {
    return this.stored
  }

  /** The CSRF token for the page. Reading it keeps the session, so the next POST can check it. */
  get csrf(): string {
    this.needed = true
    return this.data.csrf
  }

  /**
   * Loads the session for a cookie token, or starts a new one if there is none or
   * it timed out. touch = false for requests a page makes on its own (polling):
   * they must not keep an idle session alive.
   */
  static async load(db: Database, token: string | undefined, options: SessionOptions, touch = true): Promise<Session> {
    if (token !== undefined && /^[a-f0-9]{64}$/.test(token)) {
      const rows = await db.select().from(webSessions).where(eq(webSessions.id, digest(token))).limit(1)
      const row = rows[0]
      if (row !== undefined) {
        const now = Math.floor(Date.now() / 1000)
        const data = parse(row.data)
        const { idle, absolute } = timeouts(options, row.userId, row.remember)
        const expired = now - utcSeconds(row.seenAt) > idle
          || now - utcSeconds(row.createdAt) > absolute
        if (!expired) {
          if (touch) {
            await db.update(webSessions).set({ seenAt: utc() }).where(eq(webSessions.id, row.id))
          }
          return new Session(db, options, token, row.userId, row.remember, data, row.createdAt, true)
        }
        await db.delete(webSessions).where(eq(webSessions.id, row.id))
      }
    }
    return new Session(db, options, newToken(), null, false, { csrf: randomBytes(32).toString('hex') }, utc(), false)
  }

  /** New token, same data, fresh absolute timeout. Call whenever the login state changes. */
  async regenerate(): Promise<void> {
    const old = digest(this.tokenValue)
    this.tokenValue = newToken()
    this.createdAt = utc()
    if (!this.stored) {
      await this.insert()
      return
    }
    await this.db.update(webSessions)
      .set({ id: digest(this.tokenValue), userId: this.userId, remember: this.rememberValue, data: JSON.stringify(this.data), createdAt: this.createdAt, seenAt: this.createdAt })
      .where(eq(webSessions.id, old))
    this.dirty = false
  }

  async destroy(): Promise<void> {
    if (this.stored) {
      await this.db.delete(webSessions).where(eq(webSessions.id, digest(this.tokenValue)))
    }
    this.stored = false
    this.needed = false
    this.dirty = false
  }

  update(change: (data: SessionData) => void): void {
    change(this.data)
    this.dirty = true
  }

  setUser(userId: number | null): void {
    this.userId = userId
    this.dirty = true
  }

  /** Makes the session a remembered one (or a normal one). Call before regenerate() at the login. */
  setRemember(remember: boolean): void {
    this.rememberValue = remember
    this.dirty = true
  }

  /** Reads and removes the one-time message. */
  takeFlash(): string | undefined {
    const message = this.data.flash
    if (message !== undefined) {
      this.update(data => delete data.flash)
    }
    return message
  }

  isValidCsrf(submitted: string | undefined): boolean {
    if (submitted === undefined || submitted.length !== this.data.csrf.length) {
      return false
    }
    return timingSafeEqual(Buffer.from(submitted), Buffer.from(this.data.csrf))
  }

  async save(): Promise<void> {
    if (!this.stored) {
      if (this.dirty || this.needed) {
        await this.insert()
      }
      return
    }
    if (this.dirty) {
      await this.db.update(webSessions)
        .set({ userId: this.userId, remember: this.rememberValue, data: JSON.stringify(this.data) })
        .where(eq(webSessions.id, digest(this.tokenValue)))
      this.dirty = false
    }
  }

  /** Writes a new session's row; first removes the sessions whose idle or absolute timeout has passed. */
  private async insert(): Promise<void> {
    const normal = timeouts(this.options, 0, false)
    const remembered = timeouts(this.options, 0, true)
    await this.db.delete(webSessions).where(or(
      and(isNull(webSessions.userId), lt(webSessions.seenAt, utc(-anonymousIdle(this.options)))),
      and(eq(webSessions.remember, false), or(lt(webSessions.seenAt, utc(-normal.idle)), lt(webSessions.createdAt, utc(-normal.absolute)))),
      and(eq(webSessions.remember, true), or(lt(webSessions.seenAt, utc(-remembered.idle)), lt(webSessions.createdAt, utc(-remembered.absolute)))),
    ))
    await this.db.insert(webSessions).values({
      id: digest(this.tokenValue), userId: this.userId, remember: this.rememberValue, data: JSON.stringify(this.data), createdAt: this.createdAt, seenAt: this.createdAt,
    })
    this.stored = true
    this.dirty = false
  }
}

/**
 * The timeouts that apply to a session. A remembered session only counts as one while somebody
 * is logged in with it; the longer timeouts are never shorter than the normal ones, so a wrong
 * setting cannot make "remember" end a session sooner.
 */
export function timeouts(options: SessionOptions, userId: number | null, remember: boolean): { idle: number, absolute: number } {
  if (userId === null) {
    return { idle: anonymousIdle(options), absolute: options.absoluteTimeout }
  }
  if (remember) {
    return {
      idle: Math.max(options.idleTimeout, options.rememberIdleTimeout),
      absolute: Math.max(options.absoluteTimeout, options.rememberAbsoluteTimeout),
    }
  }
  return { idle: options.idleTimeout, absolute: options.absoluteTimeout }
}

/** Not logged in (a visitor of the login page, a bot, or a login or setup under way). */
function anonymousIdle(options: SessionOptions): number {
  return Math.min(options.idleTimeout, ANONYMOUS_IDLE_SECONDS)
}

function newToken(): string {
  return randomBytes(32).toString('hex')
}

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function parse(json: string): SessionData {
  const value: unknown = JSON.parse(json)
  if (typeof value !== 'object' || value === null || typeof (value as SessionData).csrf !== 'string') {
    return { csrf: randomBytes(32).toString('hex') }
  }
  return value as SessionData
}
