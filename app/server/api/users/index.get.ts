import { managedUser } from '../../lib/users'

// GET /api/users – every user with roles and status, for Einstellungen → Benutzer (super only,
// checked in server/middleware/session.ts like every route).
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const { users } = useCockpit(event)
  const [all, invitations] = await Promise.all([users.all(), users.openInvitations()])
  return { users: all.map(u => managedUser(u, invitations.get(u.id) ?? null)), me: me.id }
})
