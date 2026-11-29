import { isActive } from '../../../lib/auth'

// POST /api/users/:id/invite – a new link for someone who has not set up the access yet (the
// old link stops working). With reset: true it first removes password, authenticator app and
// recovery codes of an active user, e.g. after a lost phone; that ends their sessions too.
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const user = await userParam(event)
  const body = await readObject(event)
  const { users, log } = useCockpit(event)
  if (user.disabledAt !== null) refuse('Der Benutzer ist deaktiviert. Aktiviere ihn zuerst.')
  if (isActive(user)) {
    if (body.reset !== true) refuse('Der Benutzer hat seinen Zugang schon eingerichtet. Setze ihn zurück, um einen neuen Link zu erstellen.')
    if (user.id === me.id) refuse('Deinen eigenen Zugang kannst du nicht zurücksetzen, sonst sperrst du dich aus.')
    await userAction(() => users.resetAccess(user.id))
    await log.record('user_reset', user.id, clientIp(event))
  }
  return inviteUser(event, (await users.findById(user.id))!, me.id)
})
