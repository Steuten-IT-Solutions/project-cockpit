import { profileFromInput } from '../../lib/users'

// PUT /api/users/:id – first name, e-mail and roles. Refused if no active super user would be left,
// and for taking super from oneself.
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const user = await userParam(event)
  const profile = profileFromInput(await readObject(event))
  if (typeof profile === 'string') refuse(profile)
  // Taking super from oneself would end one's own access to this page in the middle of work.
  if (user.id === me.id && !profile.roles.includes('super')) refuse('Die Rolle Super kannst du dir nicht selbst nehmen. Das muss ein anderer Super-Benutzer tun.')
  const { users, log } = useCockpit(event)
  await userAction(() => users.updateProfile(user.id, profile))
  await log.record('user_updated', user.id, clientIp(event))
  return { message: `${user.username} gespeichert.` }
})
