// Ends a connection: its tokens stop working at once. Only the user's own connections.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  if (!(await useOAuth(event).revoke(idParam(event), user.id))) {
    throw createError({ statusCode: 404, statusMessage: 'Diese Verbindung gibt es nicht mehr.' })
  }
  await useCockpit(event).log.record('mcp_revoked', user.id, clientIp(event))
  return { ok: true }
})
