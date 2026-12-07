// Forgets one of the user's own calendars. Its blockers are removed from Microsoft 365 by the next sync.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  if (!(await useCalendar(event).deleteSource(user.id, idParam(event)))) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  return { message: 'Kalender entfernt. Seine Blocker verschwinden beim nächsten Abgleich.' }
})
