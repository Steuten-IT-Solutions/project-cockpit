// The transmission protocol (PDF) ERiC printed for a transmission.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const protocol = await useElster(event).repo.protocol(idParam(event))
  if (protocol === null) throw createError({ statusCode: 404, statusMessage: 'Kein Protokoll' })
  return sendFile(event, protocol.pdf, `ustva-${protocol.period}${protocol.test ? '-test' : ''}.pdf`, 'application/pdf', true)
})
