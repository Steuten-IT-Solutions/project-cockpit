import type { H3Event } from 'h3'
import { canAccess, parseRoles, type Area } from '#shared/lib/access'
import { AuthLog, isActive, Throttle, UserRepository } from '../lib/auth'
import { type CockpitConfig, parseConfig, type RawConfig } from '../lib/config'
import { Crypto, deriveAppKey } from '../lib/crypto'
import { database, databasePool } from '../lib/db'
import { SerialQueue } from '../lib/serial'
import { Session } from '../lib/session'

// Shared services for the server routes. Files in server/utils are auto-imported
// by Nuxt, so routes call useCockpit(event) without an import.

let crypto: { appKey: string, instance: Crypto } | undefined
let settings: { raw: string, config: CockpitConfig } | undefined

/** The validated settings; an invalid value stops every request with a clear log line. */
export function cockpitConfig(event?: H3Event): CockpitConfig {
  const runtime = useRuntimeConfig(event)
  const raw = JSON.stringify(runtime)
  if (settings?.raw !== raw) {
    settings = { raw, config: parseConfig(runtime as unknown as RawConfig) }
  }
  return settings.config
}

export function useCockpit(event: H3Event) {
  const config = useRuntimeConfig(event)
  if (crypto?.appKey !== config.appKey) {
    if (config.appKey === '') {
      throw new Error('NUXT_APP_KEY is not set.')
    }
    crypto = { appKey: config.appKey, instance: new Crypto(deriveAppKey(config.appKey)) }
  }
  const db = database(config.databaseUrl)
  return {
    db,
    pool: databasePool(config.databaseUrl),
    config: cockpitConfig(event),
    crypto: crypto.instance,
    users: new UserRepository(db),
    throttle: new Throttle(db, crypto.instance),
    log: new AuthLog(db, crypto.instance),
  }
}

export function sessionCookieName(event: H3Event): string {
  return useRuntimeConfig(event).secureCookies ? '__Host-cockpit-session' : 'cockpit_session_dev'
}

/** The session the middleware loaded for this request. */
export function requireSession(event: H3Event): Session {
  const session = event.context.session
  if (!(session instanceof Session)) {
    throw createError({ statusCode: 500, statusMessage: 'Session not loaded' })
  }
  return session
}

/**
 * The logged-in user; answers 401 otherwise, also for a disabled user or one whose access was
 * reset. Every API route except login calls it. Loaded once per request.
 */
export async function requireUser(event: H3Event) {
  const session = requireSession(event)
  if (event.context.user === undefined || event.context.user?.id !== session.userId) {
    event.context.user = session.userId === null ? null : await useCockpit(event).users.findById(session.userId)
  }
  const user = event.context.user
  if (user === null || !isActive(user)) {
    throw createError({ statusCode: 401, statusMessage: 'Bitte melde dich an.' })
  }
  return user
}

/** The logged-in user if their roles open the area; 401 or 403 otherwise. */
export async function requireArea(event: H3Event, area: Area) {
  const user = await requireUser(event)
  if (!canAccess(parseRoles(user.roles), area)) {
    throw createError({ statusCode: 403, statusMessage: 'Dafür fehlt dir die Berechtigung. Frag einen Benutzer mit der Rolle Super.' })
  }
  return user
}

/** The roles of the logged-in user (requireUser first). */
export async function userRoles(event: H3Event) {
  return parseRoles((await requireUser(event)).roles)
}

/** Writes changes of the session and (re)sends its cookie. Call before answering. */
export async function commitSession(event: H3Event): Promise<void> {
  const session = requireSession(event)
  await session.save()
  // A new session that was never needed is not stored, so it gets no cookie either.
  if (!session.isStored) {
    return
  }
  // A remembered session ("angemeldet bleiben") gets an expiry, so the browser keeps the cookie
  // when it or the installed app is closed; it is sent again with every answer, so it moves on
  // with the idle timeout. Without an expiry (normal session) the browser drops it on closing.
  // The server checks the timeouts itself either way (server/lib/session.ts).
  const maxAge = session.cookieMaxAge
  setCookie(event, sessionCookieName(event), session.token, {
    httpOnly: true,
    secure: useRuntimeConfig(event).secureCookies,
    // Lax, not Strict: Android starts the installed app with a navigation it counts as coming
    // from another site, and a Strict cookie is left off it. The server then saw no login and
    // its new anonymous session replaced the cookie, so closing the app logged the user out.
    // Lax still keeps the cookie off every cross-site request except top-level GET navigations;
    // GET never changes anything here, and every change needs the X-CSRF-Token header and passes
    // the Origin check (server/middleware/session.ts).
    sameSite: 'lax',
    path: '/',
    ...(maxAge === null ? {} : { maxAge }),
  })
}

/**
 * The client's IP. Node listens on localhost behind Apache, which appends the real
 * address as the last X-Forwarded-For entry; earlier entries can be set by anyone.
 */
export function clientIp(event: H3Event): string {
  const socket = event.node.req.socket.remoteAddress ?? ''
  const forwarded = getRequestHeader(event, 'x-forwarded-for')
  const loopback = socket === '127.0.0.1' || socket === '::1' || socket === '::ffff:127.0.0.1'
  if (loopback && forwarded !== undefined) {
    const last = forwarded.split(',').pop()?.trim()
    if (last !== undefined && last !== '') {
      return last
    }
  }
  return socket
}

/** Password and code checks of the login, one at a time (see SerialQueue). */
export const loginQueue = new SerialQueue()
