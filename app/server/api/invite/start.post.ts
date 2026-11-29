import QRCode from 'qrcode'
import { hashPassword } from '../../lib/password'
import { accountError, generateTotpSecret, provisioningUri } from '../../lib/setup'

// Step 1 of an invitation: the password; answers with the QR code for the authenticator app.
// Nothing is stored in the user yet: the session keeps it until the first code is confirmed.
export default defineEventHandler(async (event) => {
  const body = await readObject(event)
  const { users, crypto } = useCockpit(event)
  const found = await users.findInvitation(bodyString(body, 'token'))
  if (found === null) throw createError({ statusCode: 404, statusMessage: 'Der Link ist ungültig, abgelaufen oder wurde schon benutzt. Bitte um einen neuen.' })
  const password = bodyString(body, 'password')
  const error = accountError(found.user.username, password, bodyString(body, 'passwordConfirm'))
  if (error !== null) refuse(error)
  const secret = generateTotpSecret()
  const passwordHash = await hashPassword(password)
  const session = requireSession(event)
  session.update((data) => {
    data.invite = { invitationId: found.invitation.id, userId: found.user.id, passwordHash, secretEnc: crypto.encrypt(secret) }
  })
  await commitSession(event)
  return {
    qr: await QRCode.toDataURL(provisioningUri(secret, found.user.username), { errorCorrectionLevel: 'M', margin: 2, width: 220 }),
    secret: secret.replace(/(.{4})(?=.)/g, '$1 '),
  }
})
