import type { Role } from '../lib/access'

/** A user as the user administration (Einstellungen → Benutzer) shows it. */
export interface ManagedUser {
  id: number
  username: string
  firstName: string | null
  lastName: string | null
  email: string | null
  roles: Role[]
  /** invited: has not set password and authenticator app yet (new, or after a reset). */
  status: 'active' | 'invited' | 'disabled'
  /** Until when the open invitation link works (UTC); null if there is none. */
  inviteExpiresAt: string | null
  lastLoginAt: string | null
  createdAt: string
}

/** Answer of creating a user or a new link: the link is shown once, to pass it on. */
export interface InvitationResult {
  message: string
  link: string
  expiresAt: string
  mailed: boolean
}
