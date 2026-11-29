// POST /api/users/:id/disable – the user can no longer log in; open sessions end at once.
// Refused for oneself and for the last active super user.
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const user = await userParam(event)
  if (user.id === me.id) refuse('Dich selbst kannst du nicht deaktivieren.')
  const { users, log } = useCockpit(event)
  await userAction(() => users.setDisabled(user.id, true))
  await log.record('user_disabled', user.id, clientIp(event))
  return { message: `${user.username} deaktiviert.` }
})
