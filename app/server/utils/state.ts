import type { H3Event } from 'h3'
import { parseRoles } from '#shared/lib/access'
import { firstNameOf } from '#shared/lib/start'
import { isActive } from '../lib/auth'
import type { CockpitSession } from '#shared/types/session'

export type SessionState = Omit<CockpitSession, 'flash'>

/** Pending logins expire after 5 minutes, like in the PHP cockpit. */
export const PENDING_SECONDS = 5 * 60

export async function sessionState(event: H3Event): Promise<SessionState> {
  const session = requireSession(event)
  const { users } = useCockpit(event)
  const found = session.userId === null ? null : await users.findById(session.userId)
  // A disabled user (or one whose access was reset) counts as logged out.
  const user = found !== null && isActive(found) ? found : null
  return {
    user: user === null ? null : { id: user.id, username: user.username, firstName: firstNameOf(user), roles: parseRoles(user.roles) },
    pending: (await pendingUser(event)) !== null,
    csrf: session.csrf,
    rememberUntil: user === null ? null : session.rememberUntil,
    timezone: cockpitConfig(event).timezone,
  }
}

export async function pendingUser(event: H3Event) {
  const session = requireSession(event)
  const { pendingUser: id, pendingAt } = session.data
  if (id === undefined || pendingAt === undefined || Date.now() / 1000 - pendingAt > PENDING_SECONDS) {
    return null
  }
  const user = await useCockpit(event).users.findById(id)
  return user !== null && isActive(user) ? user : null
}
