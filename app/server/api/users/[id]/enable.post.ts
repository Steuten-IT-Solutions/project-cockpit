// POST /api/users/:id/enable – lifts the deactivation; password and authenticator app stay as they were.
export default defineEventHandler(async (event) => {
  const user = await userParam(event)
  const { users, log } = useCockpit(event)
  await userAction(() => users.setDisabled(user.id, false))
  await log.record('user_enabled', user.id, clientIp(event))
  return { message: `${user.username} wieder aktiv.` }
})
