import { profileFromInput, USERNAME } from '../../lib/users'

// POST /api/users – creates a user with first name, e-mail and roles, and invites them: they set
// password and authenticator app themselves through the link (server/api/invite).
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const body = await readObject(event)
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  if (!USERNAME.test(username)) refuse('Der Benutzername muss 3–64 Zeichen lang sein (Buchstaben, Ziffern, . _ -).')
  const profile = profileFromInput(body)
  if (typeof profile === 'string') refuse(profile)
  const { users, log } = useCockpit(event)
  const id = await users.createInvited(username, profile)
  if (id === null) refuse(`Den Benutzernamen „${username}“ gibt es schon.`)
  await log.record('user_created', id, clientIp(event))
  const user = (await users.findById(id))!
  return { id, ...(await inviteUser(event, user, me.id)) }
})
