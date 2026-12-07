// Renames a calendar, switches it on or off, or replaces its secret address (empty keeps the old one).
export default defineEventHandler(async (event) => {
  const id = idParam(event)
  const { pool, crypto, config, now } = useErp(event)
  const body = await readObject(event)
  const { name, url } = sourceInput(body, false)
  if (!(await calendarSync(pool, crypto, config).updateSource(id, name, url, body.enabled === true, now()))) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  return { message: body.enabled === true ? `Kalender „${name}“ gespeichert.` : `Kalender „${name}“ ist aus; seine Blocker werden beim nächsten Abgleich entfernt.` }
})
