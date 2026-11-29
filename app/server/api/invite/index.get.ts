// GET /api/invite?token=… – who the invitation link is for, before the form is shown. No login:
// the link itself (32 random bytes, stored only as SHA-256) is the proof.
export default defineEventHandler(async (event) => {
  const found = await useCockpit(event).users.findInvitation(String(getQuery(event).token ?? ''))
  if (found === null) throw createError({ statusCode: 404, statusMessage: 'Der Link ist ungültig, abgelaufen oder wurde schon benutzt. Bitte um einen neuen.' })
  return { username: found.user.username, firstName: found.user.firstName, expiresAt: found.invitation.expiresAt }
})
