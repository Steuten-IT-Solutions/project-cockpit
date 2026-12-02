import type { Role } from '../lib/access'

// Shared between the server (server/utils/state.ts) and the pages.
export interface CockpitSession {
  /**
   * firstName: as stored, or derived from the username (shared/lib/start.ts), null if neither.
   * roles: what the user may open (shared/lib/access.ts); the server checks them on every request.
   */
  user: { id: number, username: string, firstName: string | null, roles: Role[] } | null
  /** Password accepted, second factor still missing. */
  pending: boolean
  /** Sent as X-CSRF-Token with every request that changes something. */
  csrf: string
  /** Time zone for displaying times, e.g. Europe/Berlin. */
  timezone: string
  /**
   * Set when the user chose "Auf diesem Gerät angemeldet bleiben": when this login ends at the
   * latest (UTC 'YYYY-MM-DD HH:MM:SS'). null for a normal login (2 h without use).
   */
  rememberUntil: string | null
  /** One-time message for the next page. */
  flash: string | null
}
