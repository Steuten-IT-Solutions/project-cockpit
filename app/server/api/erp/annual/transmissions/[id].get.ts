// The transmission protocol (PDF) ERiC printed for a yearly return.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const sent = await useAnnual(event).repo.sent(idParam(event))
  if (sent === null || sent.protocol === null) throw createError({ statusCode: 404, statusMessage: 'Kein Protokoll' })
  return sendFile(event, sent.protocol, `${sent.name}.pdf`, 'application/pdf', true)
})
