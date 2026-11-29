import type { User } from './lib/auth'
import type { Session } from './lib/session'
import type { SessionState } from './utils/state'

declare module 'h3' {
  interface H3EventContext {
    session?: Session
    /** The logged-in user, loaded once per request by requireUser(). */
    user?: User | null
    cockpit?: SessionState & { flash: string | null }
  }
}

export {}
