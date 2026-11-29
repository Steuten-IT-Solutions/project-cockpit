import { profileFromInput, USERNAME } from '../../lib/users'

// PUT /api/users/:id – username, names, e-mail and roles. The user logs in with the new username
// from then on; sessions and the authenticator app stay valid. Refused if no active super user would be left,
// and for taking super from oneself.
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const user = await userParam(event)
  const body = await readObject(event)
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  if (!USERNAME.test(username)) refuse('Der Benutzername muss 3–64 Zeichen lang sein (Buchstaben, Ziffern, . _ -).')
  const profile = profileFromInput(body)
  if (typeof profile === 'string') refuse(profile)
  // Taking super from oneself would end one's own access to this page in the middle of work.
  if (user.id === me.id && !profile.roles.includes('super')) refuse('Die Rolle Super kannst du dir nicht selbst nehmen. Das muss ein anderer Super-Benutzer tun.')
  const { users, log } = useCockpit(event)
  if (!(await userAction(() => users.updateProfile(user.id, username, profile)))) refuse(`Den Benutzernamen „${username}“ gibt es schon.`)
  await log.record('user_updated', user.id, clientIp(event))
  return { message: `${username} gespeichert.` }
})
