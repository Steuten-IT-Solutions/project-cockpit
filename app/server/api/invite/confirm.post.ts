import { normaliseRecoveryCode } from '../../lib/recovery'
import { generateRecoveryCodes } from '../../lib/setup'
import { verify } from '../../lib/totp'

// Step 2 of an invitation: the first code from the app. Uses up the link, stores password and
// authenticator app and shows the recovery codes once. Then the user logs in as usual.
export default defineEventHandler(async (event) => {
  const body = await readObject(event)
  const { users, crypto, log } = useCockpit(event)
  const session = requireSession(event)
  const pending = session.data.invite
  const found = await users.findInvitation(bodyString(body, 'token'))
  if (found === null || pending === undefined || pending.invitationId !== found.invitation.id || pending.userId !== found.user.id) {
    throw createError({ statusCode: 409, statusMessage: 'Die Einrichtung ist abgelaufen. Bitte öffne den Link noch einmal und beginne neu.' })
  }
  const secret = crypto.decrypt(pending.secretEnc)
  const step = verify(secret, bodyString(body, 'code'), Math.floor(Date.now() / 1000), null)
  if (step === null) refuse('Der Code passt nicht. Prüfe die Uhrzeit des Handys und versuche den nächsten Code.')
  const codes = generateRecoveryCodes()
  const accepted = await users.acceptInvitation(found.invitation.id, found.user.id, pending.passwordHash, crypto.encrypt(secret), step,
    codes.map(c => crypto.hash('recovery', normaliseRecoveryCode(c))))
  session.update(data => delete data.invite)
  await commitSession(event)
  if (!accepted) throw createError({ statusCode: 409, statusMessage: 'Der Link wurde inzwischen benutzt oder ist abgelaufen. Bitte um einen neuen.' })
  await log.record('invite_accepted', found.user.id, clientIp(event))
  return { codes, username: found.user.username }
})
