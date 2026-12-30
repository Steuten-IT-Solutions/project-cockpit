// The data sent to ELSTER for a yearly return (the XML handed to ERiC), as a download. It holds no
// certificate and no PIN: ERiC signs and encrypts it only while sending.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const sent = await useAnnual(event).repo.sent(idParam(event))
  if (sent === null) throw createError({ statusCode: 404, statusMessage: 'Keine Daten' })
  return sendFile(event, Buffer.from(sent.xml, 'utf8'), `${sent.name}.xml`, 'application/xml')
})
