import { utc } from '../../../lib/time'

// Renames one of the user's own calendars, switches it on or off, or replaces its secret address
// (empty keeps the old one). Another user's calendar answers 404 like an unknown one.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = idParam(event)
  const body = await readObject(event)
  const { name, url } = sourceInput(body, false)
  if (!(await useCalendar(event).updateSource(user.id, id, name, url, body.enabled === true, utc()))) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  return { message: body.enabled === true ? `Kalender „${name}“ gespeichert.` : `Kalender „${name}“ ist aus; seine Blocker werden beim nächsten Abgleich entfernt.` }
})
